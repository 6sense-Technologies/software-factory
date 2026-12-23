import type { ZodType } from 'zod';
import type { Logger } from '../ports/logger.js';
import type { LlmClient, LlmMessage, LlmToolSchema } from '../ports/llm.js';
import { Budget } from './budget.js';
import { compactMessages, stableJson, truncateMiddle } from './truncate.js';

export type AgentStopReason = 'done' | 'max_steps' | 'budget' | 'timeout' | 'cancelled' | 'error';

export interface ToolContext {
  [key: string]: unknown;
}

export interface Tool {
  name: string;
  description: string;
  schema: ZodType;
  jsonSchema: Record<string, unknown>;
  execute(args: unknown, ctx: ToolContext): Promise<string>;
}

export interface AgentResult {
  stopReason: AgentStopReason;
  text: string;
  error?: string;
  transcript: LlmMessage[];
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
}

export interface RunAgentConfig {
  systemPrompt: string;
  task: string;
  tools: Tool[];
  limits: { maxSteps: number; maxTokens: number; maxWallMs: number };
  llm: LlmClient;
  budget: Budget;
  logger: Logger;
  signal: AbortSignal;
  model: string;
  maxTokensPerCall: number;
  toolContext?: ToolContext;
  now?: () => number;
  startedAt?: number;
  sleep?: (ms: number) => Promise<void>;
  maxOutputChars?: number;
}

function normalizeArguments(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = { ...(value as Record<string, unknown>) };
  if (record.path === undefined) {
    const alias = record.file_path ?? record.filepath ?? record.filePath;
    if (typeof alias === 'string') record.path = alias;
  }
  if (record.content === undefined) {
    const alias = record.file_content ?? record.contents;
    if (typeof alias === 'string') record.content = alias;
  }
  if (
    record.glob === undefined &&
    typeof record.path === 'string' &&
    record.content === undefined
  ) {
    record.glob = record.path;
  }
  return record;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

function retryable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const status = (error as Error & { status?: number }).status;
  if (status === 429 || (typeof status === 'number' && status >= 500)) return true;
  return /timeout/i.test(error.message);
}

function result(
  stopReason: AgentStopReason,
  text: string,
  transcript: LlmMessage[],
  budget: Budget,
  error?: string,
): AgentResult {
  return {
    stopReason,
    text,
    transcript,
    ...(error ? { error } : {}),
    usage: {
      inputTokens: budget.inputTokens,
      outputTokens: budget.outputTokens,
      costUsd: budget.costUsdTotal,
    },
  };
}

export async function runAgent(cfg: RunAgentConfig): Promise<AgentResult> {
  const now = cfg.now ?? Date.now;
  const startedAt = cfg.startedAt ?? now();
  const sleep = cfg.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const messages: LlmMessage[] = [{ role: 'user', content: cfg.task }];
  const repeats = new Map<string, number>();
  let malformed = 0;
  let text = '';
  const finishTool: LlmToolSchema = {
    name: 'finish',
    description: 'Finish the task with a result',
    inputSchema: {
      type: 'object',
      properties: { result: { type: 'string' } },
      required: ['result'],
    },
  };
  const tools: LlmToolSchema[] = [
    ...cfg.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.jsonSchema,
    })),
    finishTool,
  ];

  for (let step = 1; step <= cfg.limits.maxSteps; step += 1) {
    if (cfg.signal.aborted) return result('cancelled', text, messages, cfg.budget, 'cancelled');
    if (now() - startedAt > cfg.limits.maxWallMs) {
      return result('timeout', text, messages, cfg.budget, 'timeout');
    }
    const before = cfg.budget.overBudget();
    if (before === 'time') return result('timeout', text, messages, cfg.budget, 'timeout');
    if (before) return result('budget', text, messages, cfg.budget, before);

    let response: Awaited<ReturnType<LlmClient['chat']>> | undefined;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      try {
        response = await cfg.llm.chat({
          system: cfg.systemPrompt,
          messages: compactMessages(messages),
          tools,
          model: cfg.model,
          maxTokens: cfg.maxTokensPerCall,
          signal: cfg.signal,
        });
        break;
      } catch (error) {
        cfg.logger.warn({ attempt, err: errorMessage(error) }, 'llm call failed');
        if (!retryable(error) || attempt === 5) {
          return result('error', text, messages, cfg.budget, errorMessage(error));
        }
        await sleep(Math.min(1_000 * 2 ** (attempt - 1), 8_000));
      }
    }
    if (!response) return result('error', text, messages, cfg.budget, 'empty llm response');
    if (response.text.trim().length === 0 && response.toolCalls.length === 0) {
      return result('error', text, messages, cfg.budget, 'empty response');
    }
    cfg.budget.charge(cfg.model, response.usage);
    text = response.text;
    messages.push({ role: 'assistant', content: response.text, toolCalls: response.toolCalls });
    const after = cfg.budget.overBudget();
    if (after === 'time' || now() - startedAt > cfg.limits.maxWallMs) {
      return result('timeout', text, messages, cfg.budget, 'timeout');
    }
    if (after) return result('budget', text, messages, cfg.budget, after);
    if (response.stopReason === 'max_tokens') {
      return result('error', text, messages, cfg.budget, 'max_tokens');
    }
    if (response.toolCalls.length === 0) return result('done', text, messages, cfg.budget);

    const batch = new Map<string, { done: boolean; malformed: boolean; text: string }>();
    for (const call of response.toolCalls) {
      const signature = `${call.name}:${stableJson(call.arguments)}`;
      let output = batch.get(signature);
      if (!output) {
        const seen = (repeats.get(signature) ?? 0) + 1;
        repeats.set(signature, seen);
        if (seen >= 3) {
          return result(
            'error',
            text,
            messages,
            cfg.budget,
            `loop_detected:${call.name} ${stableJson(call.arguments).slice(0, 180)}`,
          );
        }
        output = await executeCall(call, cfg);
        batch.set(signature, output);
        cfg.logger.info(
          { tool: call.name, args: stableJson(call.arguments).slice(0, 180) },
          'tool call',
        );
      }
      if (output.done) return result('done', output.text, messages, cfg.budget);
      if (output.malformed) {
        malformed += 1;
        messages.push({ role: 'user', content: output.text, toolCallId: call.id });
        if (malformed >= 2) return result('error', text, messages, cfg.budget, 'malformed_tool');
        continue;
      }
      malformed = 0;
      const clipped = truncateMiddle(output.text, cfg.maxOutputChars ?? 8_000);
      messages.push({ role: 'user', content: clipped.text, toolCallId: call.id });
    }
  }
  return result('max_steps', text, messages, cfg.budget, 'max_steps');
}

async function executeCall(
  call: { id: string; name: string; arguments: unknown },
  cfg: RunAgentConfig,
): Promise<{ done: boolean; malformed: boolean; text: string }> {
  if (call.name === 'finish') {
    const record = call.arguments;
    const value =
      typeof record === 'object' && record !== null && 'result' in record
        ? (record as { result: unknown }).result
        : undefined;
    if (typeof value !== 'string' || value.trim().length === 0) {
      return { done: false, malformed: true, text: 'finish requires a non-empty result string' };
    }
    return { done: true, malformed: false, text: value };
  }
  const tool = cfg.tools.find((item) => item.name === call.name);
  if (!tool) return { done: false, malformed: true, text: `unknown tool ${call.name}` };
  const parsed = tool.schema.safeParse(normalizeArguments(call.arguments));
  if (!parsed.success) {
    return {
      done: false,
      malformed: true,
      text: parsed.error.issues.map((issue) => issue.message).join('; '),
    };
  }
  try {
    const text = await tool.execute(parsed.data, cfg.toolContext ?? {});
    return { done: false, malformed: false, text };
  } catch (error) {
    return { done: false, malformed: false, text: `tool error: ${errorMessage(error)}` };
  }
}
