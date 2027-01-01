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
    board: z
      .object({
        id: z.string().min(1),
        name: z.string().min(1),
      })
      .strict()
      .optional(),
    jira: z
      .object({
        base_url: z.string().url(),
        bot_email: z.string().min(1),
        bot_account_id: z.string().min(1),
      })
      .strict()
      .optional(),
    github: z
      .object({
        auth_mode: z.enum(['pat', 'app']),
      })
      .strict()
      .optional(),
  })
  .strict();

export const projectsFileSchema = z
  .object({ projects: z.record(z.string(), projectSchema) })
  .strict();
export type ProjectsFile = z.infer<typeof projectsFileSchema>;
export type ProjectConfig = z.infer<typeof projectSchema>;

export const connectionsSchema = z
  .object({
    jira: z
      .object({
        base_url: z.string().url(),
        bot_email: z.string().min(1),
        bot_account_id: z.string().min(1),
      })
      .strict(),
    github: z
      .object({
        auth_mode: z.enum(['pat', 'app']),
      })
      .strict(),
  })
  .strict();

export type ConnectionsFile = z.infer<typeof connectionsSchema>;

export const operatorProjectSchema = z
  .object({
    key: z.string().regex(/^[A-Z][A-Z0-9]+$/),
    boardId: z.string().min(1),
    boardName: z.string().min(1),
    repo: z.string().regex(/^[^/\s]+\/[^/\s]+$/),
    baseBranch: z.string().min(1),
    testCommand: z.string().min(1),
    lintCommand: z.string().min(1),
    typecheckCommand: z.string().min(1),
    allowedPaths: z.string().min(1),
    forbiddenPaths: z.string(),
    sandboxImage: z.string().min(1),
    triggerLabel: z.string().min(1),
    readyStatus: z.string().min(1),
    allowedRequesters: z.string().min(1),
    specReview: z.string().min(1),
    specApproved: z.string().min(1),
    inReview: z.string().min(1),
    needsHuman: z.string().min(1),
    changesRequested: z.string().min(1),
    highRiskAreas: z.string().min(1),
    maxConcurrentRuns: z.number().int().positive(),
    maxCostUsdPerRun: z.number().positive(),
    maxRunsPerDay: z.number().int().positive(),
    maxStageAttempts: z.number().int().positive(),
    gateReminderDays: z.number().int().positive(),
    gateStaleDays: z.number().int().positive(),
    jiraBaseUrl: z.string().url(),
    jiraBotEmail: z.string().min(1),
    jiraBotAccountId: z.string().min(1),
    jiraApiToken: z.string().optional(),
    jiraWebhookSecret: z.string().optional(),
    githubAuthMode: z.enum(['pat', 'app']),
    githubPat: z.string().optional(),
    githubWebhookSecret: z.string().optional(),
  })
  .strict();

export const operatorConfigSchema = z
  .object({
    connections: z
      .object({
        jira: z
          .object({
            baseUrl: z.string().url(),
            botEmail: z.string().min(1),
            botAccountId: z.string().min(1),
            apiToken: z.string().optional(),
            webhookSecret: z.string().optional(),
          })
          .strict(),
        github: z
          .object({
            authMode: z.enum(['pat', 'app']),
            pat: z.string().optional(),
            webhookSecret: z.string().optional(),
          })
          .strict(),
      })
      .strict()
      .optional(),
    projects: z.array(operatorProjectSchema).min(1),
  })
  .strict();

export type OperatorConfig = z.infer<typeof operatorConfigSchema>;
export type OperatorProject = z.infer<typeof operatorProjectSchema>;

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
  DOCKER_SOCKET: z.string().optional(),
  SANDBOX_IMAGE: z.string().optional(),
  PROJECTS_FILE: z.string().default('config/projects.yaml'),
  PRICING_FILE: z.string().default('config/pricing.yaml'),
});

export type FactoryEnv = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): FactoryEnv {
  return envSchema.parse(source);
}
