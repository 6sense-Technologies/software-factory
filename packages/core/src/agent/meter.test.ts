import { describe, expect, it } from 'vitest';
import { MemoryFactoryStore, sampleBudget } from '../../../adapters/src/fakes/memory-store.js';
import type { LlmChatRequest, LlmChatResponse, LlmClient } from '../ports/llm.js';
import { meterLlm } from './meter.js';

class FixedLlm implements LlmClient {
  async chat(_request: LlmChatRequest): Promise<LlmChatResponse> {
    return {
      text: 'ok',
      toolCalls: [],
      usage: { inputTokens: 12, outputTokens: 4 },
      stopReason: 'end',
    };
  }
}

describe('meterLlm', () => {
  it('records estimated and actual tokens and updates run totals', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'PROJ-9', jiraProject: 'PROJ' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
    });
    const llm = meterLlm(new FixedLlm(), {
      store,
      prices: { 'gpt-4.1-mini': { inputPerMillion: 0.4, outputPerMillion: 1.6 } },
      runId: run.id,
      stage: () => 'SPEC_RUNNING',
    });
    await llm.chat({
      system: 'Write a spec.',
      messages: [{ role: 'user', content: 'Add a health check.' }],
      tools: [],
      model: 'gpt-4.1-mini',
      maxTokens: 8000,
    });
    const usages = await store.listPromptUsages(run.id);
    expect(usages).toHaveLength(1);
    expect(usages[0]?.prompt).toBe('spec');
    expect(usages[0]?.estimatedInputTokens).toBeGreaterThan(0);
    expect(usages[0]?.estimatedOutputTokens).toBe(8000);
    expect(usages[0]?.actualInputTokens).toBe(12);
    expect(usages[0]?.actualOutputTokens).toBe(4);
    const updated = await store.findRunById(run.id);
    expect(updated?.tokensIn).toBe(12);
    expect(updated?.tokensOut).toBe(4);
    expect(updated?.costUsd).toBeGreaterThan(0);
  });
});
