import type { LlmChatRequest } from '../ports/llm.js';
import { stableJson } from './truncate.js';

export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateRequestTokens(request: LlmChatRequest): number {
  let chars = request.system.length;
  for (const message of request.messages) {
    chars += message.content.length;
    if (message.toolCallId) chars += message.toolCallId.length;
    if (message.toolCalls) chars += stableJson(message.toolCalls).length;
  }
  for (const tool of request.tools) {
    chars += tool.name.length + tool.description.length + stableJson(tool.inputSchema).length;
  }
  return estimateTokens('x'.repeat(chars));
}

export function promptNameForStage(stage: string): string {
  if (stage === 'INPUT_CHECK') return 'input-check';
  if (stage === 'SPEC_RUNNING') return 'spec';
  if (stage === 'BUILD_RUNNING') return 'build';
  if (stage === 'TEST_RUNNING') return 'test';
  if (stage === 'PR_OPENING') return 'pr';
  return stage.toLowerCase();
}
