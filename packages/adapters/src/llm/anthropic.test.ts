import { describe, expect, it } from 'vitest';
import { AnthropicLlmClient } from './anthropic.js';

describe('anthropic client', () => {
  it('maps text and tool calls from the SDK response', async () => {
    const llm = new AnthropicLlmClient({
      messages: {
        async create(body) {
          expect(body.model).toBe('strong');
          return {
            content: [
              { type: 'text', text: 'hello' },
              { type: 'tool_use', id: '1', name: 'finish', input: { result: 'ok' } },
            ],
            usage: { input_tokens: 4, output_tokens: 6 },
            stop_reason: 'tool_use',
          };
        },
      },
    });
    const response = await llm.chat({
      system: 'sys',
      messages: [{ role: 'user', content: 'task' }],
      tools: [{ name: 'finish', description: 'done', inputSchema: { type: 'object' } }],
      model: 'strong',
      maxTokens: 100,
    });
    expect(response.text).toBe('hello');
    expect(response.toolCalls[0]?.name).toBe('finish');
    expect(response.usage).toEqual({ inputTokens: 4, outputTokens: 6 });
    expect(response.stopReason).toBe('tool_use');
  });
});
