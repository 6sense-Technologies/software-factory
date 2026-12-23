import { describe, expect, it } from 'vitest';
import type { LlmChatResponse, LlmClient, Logger } from '@factory/core';
import { runFactoryCli } from './run.js';

const logger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return logger;
  },
};

function llm(text: string): LlmClient {
  return {
    async chat(): Promise<LlmChatResponse> {
      return { text, toolCalls: [], usage: { inputTokens: 3, outputTokens: 2 }, stopReason: 'end' };
    },
  };
}

describe('factory cli', () => {
  it('runs one core agent task and prints the result', async () => {
    const lines: string[] = [];
    const code = await runFactoryCli(
      ['run', '--task', 'say hello'],
      {
        stdout: (text) => lines.push(text),
        stderr: () => {},
      },
      {
        llm: llm('hello'),
        logger,
        prices: { cheap: { inputPerMillion: 1, outputPerMillion: 1 } },
        model: 'cheap',
        now: () => 0,
      },
    );
    expect(code).toBe(0);
    expect(lines.join('')).toContain('hello');
  });

  it('fails when the task is missing', async () => {
    const errors: string[] = [];
    const code = await runFactoryCli(
      ['run'],
      { stdout: () => {}, stderr: (text) => errors.push(text) },
      {
        llm: llm(''),
        logger,
        prices: { cheap: { inputPerMillion: 1, outputPerMillion: 1 } },
        model: 'cheap',
        now: () => 0,
      },
    );
    expect(code).toBe(1);
    expect(errors.join('')).toContain('missing --task');
  });

  it('fails doctor when a required check is missing', async () => {
    const errors: string[] = [];
    const code = await runFactoryCli(
      ['doctor'],
      { stdout: () => {}, stderr: (text) => errors.push(text) },
      {
        llm: llm(''),
        logger,
        prices: {},
        model: '',
        probes: {
          database: async () => {
            throw new Error('set DATABASE_URL');
          },
        },
      },
    );
    expect(code).toBe(1);
    expect(errors.join('')).toContain('FAIL database: set DATABASE_URL');
  });
});
