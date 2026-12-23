import { readFile } from 'node:fs/promises';
import {
  envSchema,
  projectsFileSchema,
  type FactoryEnv,
  type ModelPrice,
  type ProjectsFile,
} from '@factory/core';
import { parse } from 'yaml';

export async function loadProjects(file: string): Promise<ProjectsFile> {
  const raw: unknown = parse(await readFile(file, 'utf8'));
  return projectsFileSchema.parse(raw);
}

export async function loadPricing(file: string): Promise<Record<string, ModelPrice>> {
  const raw: unknown = parse(await readFile(file, 'utf8'));
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('models' in raw) ||
    !raw.models ||
    typeof raw.models !== 'object'
  ) {
    throw new Error(`pricing file ${file} needs a models map`);
  }
  const prices: Record<string, ModelPrice> = {};
  for (const [model, value] of Object.entries(raw.models)) {
    if (!value || typeof value !== 'object')
      throw new Error(`pricing for ${model} is not an object`);
    const input = 'input_per_million' in value ? value.input_per_million : undefined;
    const output = 'output_per_million' in value ? value.output_per_million : undefined;
    if (typeof input !== 'number' || typeof output !== 'number') {
      throw new Error(`pricing for ${model} needs input_per_million and output_per_million`);
    }
    prices[model] = { inputPerMillion: input, outputPerMillion: output };
  }
  return prices;
}

export function doctorProbes(
  env: Record<string, string | undefined>,
): Record<string, () => Promise<void>> {
  return {
    env: async () => {
      envSchema.parse(env);
    },
    projects: async () => {
      await loadProjects(env.PROJECTS_FILE || 'config/projects.yaml');
    },
    pricing: async () => {
      const prices = await loadPricing(env.PRICING_FILE || 'config/pricing.yaml');
      for (const name of ['LLM_MODEL_STRONG', 'LLM_MODEL_CHEAP'] as const) {
        const model = env[name];
        if (!model) throw new Error(`set ${name}`);
        if (!prices[model])
          throw new Error(`add ${model} to ${env.PRICING_FILE || 'config/pricing.yaml'}`);
      }
    },
    github: async () => {
      if (env.GITHUB_AUTH_MODE !== 'pat' && env.GITHUB_AUTH_MODE !== 'app') {
        throw new Error('set GITHUB_AUTH_MODE to pat or app');
      }
      if (env.GITHUB_AUTH_MODE === 'pat' && !env.GITHUB_PAT) throw new Error('set GITHUB_PAT');
      if (
        env.GITHUB_AUTH_MODE === 'app' &&
        (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY || !env.GITHUB_INSTALLATION_ID)
      ) {
        throw new Error('set GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, and GITHUB_INSTALLATION_ID');
      }
    },
    jira: async () => {
      if (
        !env.JIRA_BASE_URL ||
        !env.JIRA_BOT_EMAIL ||
        !env.JIRA_API_TOKEN ||
        !env.JIRA_BOT_ACCOUNT_ID
      ) {
        throw new Error(
          'set JIRA_BASE_URL, JIRA_BOT_EMAIL, JIRA_API_TOKEN, and JIRA_BOT_ACCOUNT_ID',
        );
      }
    },
    llm: async () => {
      const provider = env.LLM_PROVIDER || 'anthropic';
      if (provider === 'openai') {
        if (!env.OPENAI_API_KEY) throw new Error('set OPENAI_API_KEY');
        return;
      }
      if (provider !== 'anthropic') throw new Error('set LLM_PROVIDER to anthropic or openai');
      if (!env.ANTHROPIC_API_KEY) throw new Error('set ANTHROPIC_API_KEY');
    },
  };
}

export function parseEnv(env: Record<string, string | undefined>): FactoryEnv {
  return envSchema.parse(env);
}
