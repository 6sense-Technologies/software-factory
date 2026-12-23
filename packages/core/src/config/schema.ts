import { z } from 'zod';

export const repoConfigSchema = z
  .object({
    repo: z.string().regex(/^[^/\s]+\/[^/\s]+$/),
    base_branch: z.string().min(1),
    test_command: z.string().min(1),
    lint_command: z.string().min(1),
    typecheck_command: z.string().min(1),
    allowed_paths: z.array(z.string()).min(1),
    forbidden_paths: z.array(z.string()),
    sandbox_image: z.string().min(1),
  })
  .strict();

export const projectSchema = z
  .object({
    repos: z.array(repoConfigSchema).min(1),
    trigger: z.object({ label: z.string().min(1), ready_status: z.string().min(1) }).strict(),
    allowed_requesters: z.array(z.string().min(1)),
    limits: z
      .object({
        max_concurrent_runs: z.number().int().positive(),
        max_cost_usd_per_run: z.number().positive(),
        max_runs_per_day: z.number().int().positive(),
        max_stage_attempts: z.number().int().positive(),
        gate_reminder_days: z.number().int().positive(),
        gate_stale_days: z.number().int().positive(),
      })
      .strict(),
    statuses: z
      .object({
        spec_review: z.string().min(1),
        spec_approved: z.string().min(1),
        in_review: z.string().min(1),
        needs_human: z.string().min(1),
        changes_requested: z.string().min(1),
      })
      .strict(),
    high_risk_areas: z
      .array(z.string())
      .default(['auth', 'payments', 'migrations', 'infra', 'secrets']),
  })
  .strict();

export const projectsFileSchema = z
  .object({ projects: z.record(z.string(), projectSchema) })
  .strict();
export type ProjectsFile = z.infer<typeof projectsFileSchema>;
export type ProjectConfig = z.infer<typeof projectSchema>;

export const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  ARTIFACT_DIR: z.string().default('artifacts'),
  ADMIN_API_TOKEN: z.string().min(16),
  PUBLIC_BASE_URL: z.string().url(),
  LLM_PROVIDER: z.enum(['anthropic', 'openai']).default('anthropic'),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  LLM_MODEL_STRONG: z.string().optional(),
  LLM_MODEL_CHEAP: z.string().optional(),
  JIRA_BASE_URL: z.string().url().optional(),
  JIRA_AUTH_MODE: z.enum(['basic']).default('basic'),
  JIRA_BOT_EMAIL: z.string().optional(),
  JIRA_API_TOKEN: z.string().optional(),
  JIRA_BOT_ACCOUNT_ID: z.string().optional(),
  JIRA_WEBHOOK_SECRET: z.string().min(8),
  GITHUB_AUTH_MODE: z.enum(['pat', 'app']).optional(),
  GITHUB_PAT: z.string().optional(),
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_PRIVATE_KEY: z.string().optional(),
  GITHUB_INSTALLATION_ID: z.string().optional(),
  GITHUB_WEBHOOK_SECRET: z.string().optional(),
  GIT_BOT_NAME: z.string().default('Factory Bot'),
  GIT_BOT_EMAIL: z.string().default('factory-bot@example.com'),
  PODMAN_SOCKET: z.string().optional(),
  SANDBOX_IMAGE: z.string().optional(),
  PROJECTS_FILE: z.string().default('config/projects.yaml'),
  PRICING_FILE: z.string().default('config/pricing.yaml'),
});

export type FactoryEnv = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): FactoryEnv {
  return envSchema.parse(source);
}
