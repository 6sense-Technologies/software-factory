import type {
  LlmChatRequest,
  LlmChatResponse,
  LlmClient,
  LlmMessage,
  LlmToolCall,
} from '@factory/core';
import OpenAI from 'openai';
import type { ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions';

interface OpenAiToolCall {
  id: string;
  function?: { name?: string; arguments?: string };
}

export interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

export interface OpenAiChatBody {
  model: string;
  max_completion_tokens: number;
  messages: OpenAiMessage[];
  tools: Array<{
    type: 'function';
    function: { name: string; description: string; parameters: Record<string, unknown> };
  }>;
}

export interface OpenAiChatResult {
  choices: Array<{
    finish_reason?: string | null;
    message?: { content?: string | null; tool_calls?: OpenAiToolCall[] };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export interface OpenAiChatClient {
  create(body: OpenAiChatBody, signal?: AbortSignal): Promise<OpenAiChatResult>;
}

function argumentsJson(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value ?? {});
}

function parseArguments(raw: string | undefined): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function answersToolCall(messages: readonly OpenAiMessage[], toolCallId: string): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role === 'tool') continue;
    return (
      message.role === 'assistant' &&
      Boolean(message.tool_calls?.some((call) => call.id === toolCallId))
    );
  }
  return false;
}

function toMessages(system: string, messages: LlmMessage[]): OpenAiMessage[] {
  const converted: OpenAiMessage[] = [{ role: 'system', content: system }];
  for (const message of messages) {
    if (message.toolCallId) {
      converted.push(
        answersToolCall(converted, message.toolCallId)
          ? { role: 'tool', content: message.content, tool_call_id: message.toolCallId }
          : { role: 'user', content: message.content },
      );
      continue;
    }
    if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
      converted.push({
        role: 'assistant',
        content: message.content.length > 0 ? message.content : null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: argumentsJson(call.arguments) },
        })),
      });
      continue;
    }
    converted.push({ role: message.role, content: message.content });
  }
  return converted;
}

export class OpenAiLlmClient implements LlmClient {
  constructor(private readonly client: OpenAiChatClient) {}

  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    const response = await this.client.create(
      {
        model: request.model,
        max_completion_tokens: request.maxTokens,
        messages: toMessages(request.system, request.messages),
        tools: request.tools.map((tool) => ({
          type: 'function',
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema,
          },
        })),
      },
      request.signal,
    );
    const choice = response.choices[0];
    const toolCalls: LlmToolCall[] = (choice?.message?.tool_calls ?? [])
      .filter((call) => call.id.length > 0 && call.function?.name)
      .map((call) => ({
        id: call.id,
        name: call.function?.name ?? '',
        arguments: parseArguments(call.function?.arguments),
      }));
    const finish = choice?.finish_reason;
    return {
      text: choice?.message?.content ?? '',
      toolCalls,
      usage: {
        inputTokens: response.usage?.prompt_tokens ?? 0,
        outputTokens: response.usage?.completion_tokens ?? 0,
      },
      stopReason: finish === 'tool_calls' ? 'tool_use' : finish === 'length' ? 'max_tokens' : 'end',
    };
  }
}

export function createOpenAiClient(apiKey: string): LlmClient {
  const client = new OpenAI({ apiKey });
  return new OpenAiLlmClient({
    create: (body, signal) =>
      client.chat.completions.create(
        body as ChatCompletionCreateParamsNonStreaming,
        signal ? { signal } : undefined,
      ) as Promise<OpenAiChatResult>,
  });
}
