import { runDoctor } from '@factory/core';
import { describe, expect, it } from 'vitest';
import { doctorProbes, loadPricing, loadProjects } from './load.js';

describe('config loading', () => {
  it('reads the example project and pricing files', async () => {
    const projects = await loadProjects('config/projects.yaml');
    const prices = await loadPricing('config/pricing.yaml');
    expect(projects.projects.PROJ?.repos[0]?.repo).toBe('zihadihaque-6sensehq/demo-service');
    expect(prices['example-strong']?.outputPerMillion).toBe(15);
  });

  it('fails doctor when required credentials are blank', async () => {
    const report = await runDoctor(doctorProbes({}));
    expect(report.ok).toBe(false);
    expect(report.checks.find((check) => check.name === 'env')?.ok).toBe(false);
    expect(report.checks.find((check) => check.name === 'pricing')?.fix).toContain(
      'LLM_MODEL_STRONG',
    );
    expect(report.checks.find((check) => check.name === 'llm')?.fix).toBe('set ANTHROPIC_API_KEY');
  });

  it('asks for the OpenAI key when that provider is selected', async () => {
    const report = await runDoctor(doctorProbes({ LLM_PROVIDER: 'openai' }));
    expect(report.checks.find((check) => check.name === 'llm')?.fix).toBe('set OPENAI_API_KEY');
  });
});
