import Anthropic from '@anthropic-ai/sdk';
import type { LlmChatRequest, LlmChatResponse, LlmClient, LlmToolCall } from '@factory/core';

interface AnthropicMessageClient {
  messages: {
    create(body: Record<string, unknown>): Promise<{
      content: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }>;
      usage?: { input_tokens?: number; output_tokens?: number };
      stop_reason?: string | null;
    }>;
  };
}

export class AnthropicLlmClient implements LlmClient {
  constructor(private readonly client: AnthropicMessageClient) {}

  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    const response = await this.client.messages.create({
      model: request.model,
      max_tokens: request.maxTokens,
      system: request.system,
      messages: request.messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
      tools: request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
      })),
    });
    const toolCalls: LlmToolCall[] = response.content
      .filter((block) => block.type === 'tool_use' && block.id && block.name)
      .map((block) => ({ id: block.id ?? '', name: block.name ?? '', arguments: block.input }));
    const text = response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('');
    return {
      text,
      toolCalls,
      usage: {
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
      },
      stopReason:
        response.stop_reason === 'tool_use'
          ? 'tool_use'
          : response.stop_reason === 'max_tokens'
            ? 'max_tokens'
            : 'end',
    };
  }
}

export function createAnthropicClient(apiKey: string): LlmClient {
  const client = new Anthropic({ apiKey });
  return new AnthropicLlmClient({
    messages: {
      create: (body) => client.messages.create(body as never),
    },
  });
}
