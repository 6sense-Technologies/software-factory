import { describe, expect, it } from 'vitest';
import { OpenAiLlmClient, type OpenAiChatBody } from './openai.js';

describe('openai client', () => {
  it('maps chat messages, tool calls, and token usage', async () => {
    let sent: OpenAiChatBody | undefined;
    const llm = new OpenAiLlmClient({
      async create(body) {
        sent = body;
        return {
          choices: [
            {
              finish_reason: 'tool_calls',
              message: {
                content: 'checking',
                tool_calls: [
                  { id: 'call-1', function: { name: 'finish', arguments: '{"result":"ok"}' } },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 11, completion_tokens: 4 },
        };
      },
    });
    const response = await llm.chat({
      system: 'sys',
      messages: [
        { role: 'user', content: 'task' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'call-0', name: 'read', arguments: { path: 'src/main.ts' } }],
        },
        { role: 'user', content: 'file contents', toolCallId: 'call-0' },
      ],
      tools: [{ name: 'finish', description: 'done', inputSchema: { type: 'object' } }],
      model: 'gpt-4.1-mini',
      maxTokens: 200,
    });
    expect(sent?.model).toBe('gpt-4.1-mini');
    expect(sent?.messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect(sent?.messages[2]?.role).toBe('assistant');
    expect(sent?.messages[3]).toEqual({
      role: 'tool',
      content: 'file contents',
      tool_call_id: 'call-0',
    });
    expect(response.text).toBe('checking');
    expect(response.toolCalls).toEqual([
      { id: 'call-1', name: 'finish', arguments: { result: 'ok' } },
    ]);
    expect(response.usage).toEqual({ inputTokens: 11, outputTokens: 4 });
    expect(response.stopReason).toBe('tool_use');
  });
});
