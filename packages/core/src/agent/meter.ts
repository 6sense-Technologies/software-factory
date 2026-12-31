import { costUsd, type ModelPrice } from './budget.js';
import { estimateRequestTokens, promptNameForStage } from './tokens.js';
import type { FactoryStore } from '../ports/repository.js';
import type { LlmChatRequest, LlmChatResponse, LlmClient } from '../ports/llm.js';

export interface MeterLlmOptions {
  store: FactoryStore;
  prices: Readonly<Record<string, ModelPrice>>;
  runId: string;
  stage: () => string;
}

export function meterLlm(inner: LlmClient, options: MeterLlmOptions): LlmClient {
  let callIndex: number | null = null;
  return {
    async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
      const estimatedInputTokens = estimateRequestTokens(request);
      const estimatedOutputTokens = Math.max(0, request.maxTokens);
      const response = await inner.chat(request);
      if (callIndex === null) {
        const existing = await options.store.listPromptUsages(options.runId);
        callIndex = existing.reduce((max, row) => Math.max(max, row.callIndex), 0);
      }
      callIndex += 1;
      const stage = options.stage();
      const price = options.prices[request.model];
      const cost = price ? costUsd(price, response.usage) : 0;
      await options.store.insertPromptUsage({
        runId: options.runId,
        stage,
        prompt: promptNameForStage(stage),
        callIndex,
        model: request.model,
        estimatedInputTokens,
        estimatedOutputTokens,
        actualInputTokens: response.usage.inputTokens,
        actualOutputTokens: response.usage.outputTokens,
        costUsd: cost,
      });
      await options.store.addUsage(
        options.runId,
        response.usage.inputTokens,
        response.usage.outputTokens,
        cost,
      );
      return response;
    },
  };
}
