import { describe, expect, it } from 'vitest';
import { estimateRequestTokens, estimateTokens, promptNameForStage } from './tokens.js';

describe('token estimates', () => {
  it('estimates one token per four characters', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });

  it('counts system, messages, and tools in the request estimate', () => {
    const tokens = estimateRequestTokens({
      system: 'sys',
      messages: [{ role: 'user', content: 'hello world' }],
      tools: [{ name: 'read', description: 'read a file', inputSchema: { type: 'object' } }],
      model: 'gpt-4.1-mini',
      maxTokens: 400,
    });
    expect(tokens).toBeGreaterThan(estimateTokens('syshello world'));
  });

  it('maps factory stages to prompt names', () => {
    expect(promptNameForStage('INPUT_CHECK')).toBe('input-check');
    expect(promptNameForStage('SPEC_RUNNING')).toBe('spec');
    expect(promptNameForStage('BUILD_RUNNING')).toBe('build');
    expect(promptNameForStage('TEST_RUNNING')).toBe('test');
  });
});
