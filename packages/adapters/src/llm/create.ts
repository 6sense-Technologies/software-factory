import type { FactoryEnv, LlmClient } from '@factory/core';
import { createAnthropicClient } from './anthropic.js';
import { createOpenAiClient } from './openai.js';

export function createLlmClient(env: FactoryEnv): LlmClient {
  if (env.LLM_PROVIDER === 'openai') {
    if (!env.OPENAI_API_KEY) throw new Error('set OPENAI_API_KEY');
    return createOpenAiClient(env.OPENAI_API_KEY);
  }
  if (!env.ANTHROPIC_API_KEY) throw new Error('set ANTHROPIC_API_KEY');
  return createAnthropicClient(env.ANTHROPIC_API_KEY);
}
