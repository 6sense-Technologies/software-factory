#!/usr/bin/env tsx
import { runFactoryCli } from './run.js';

const code = await runFactoryCli(
  process.argv.slice(2),
  {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  },
  {
    llm: {
      async chat() {
        throw new Error('wire an LlmClient before using factory run outside tests');
      },
    },
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      child() {
        return this;
      },
    },
    prices: {},
    model: process.env.LLM_MODEL_CHEAP ?? '',
  },
);

process.exit(code);
