import { readFile, writeFile } from 'node:fs/promises';
import {
  connectionsSchema,
  operatorConfigSchema,
  projectsFileSchema,
  type ConnectionsFile,
  type OperatorConfig,
  type OperatorProject,
  type ProjectConfig,
  type ProjectsFile,
} from '@factory/core';
import { parse, stringify } from 'yaml';
import { loadProjects } from './load.js';

export interface PublicProject extends Omit<
  OperatorProject,
  'jiraApiToken' | 'jiraWebhookSecret' | 'githubPat' | 'githubWebhookSecret'
> {
  jiraTokenSet: boolean;
  jiraWebhookSecretSet: boolean;
  githubPatSet: boolean;
  githubWebhookSecretSet: boolean;
}

export interface PublicConfig {
  connections: {
    jira: {
      baseUrl: string;
      botEmail: string;
      botAccountId: string;
      tokenSet: boolean;
      webhookSecretSet: boolean;
    };
    github: {
      authMode: 'pat' | 'app';
      patSet: boolean;
      webhookSecretSet: boolean;
    };
  };
  projects: PublicProject[];
}

export function projectSecretKey(
  kind: 'JIRA_API_TOKEN' | 'JIRA_WEBHOOK_SECRET' | 'GITHUB_PAT' | 'GITHUB_WEBHOOK_SECRET',
  projectKey: string,
): string {
  return `${kind}__${projectKey}`;
}

function secretSet(
  env: Record<string, string | undefined>,
  kind: 'JIRA_API_TOKEN' | 'JIRA_WEBHOOK_SECRET' | 'GITHUB_PAT' | 'GITHUB_WEBHOOK_SECRET',
  projectKey: string,
): boolean {
  return Boolean(env[projectSecretKey(kind, projectKey)] || env[kind]);
}

function list(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function projectToOperator(
  key: string,
  project: ProjectConfig,
  connections: ConnectionsFile,
): OperatorProject {
  const repo = project.repos[0];
  if (!repo) throw new Error(`project ${key} has no repository`);
  return {
    key,
    boardId: project.board?.id ?? key,
    boardName: project.board?.name ?? `${key} board`,
    repo: repo.repo,
    baseBranch: repo.base_branch,
    testCommand: repo.test_command,
    lintCommand: repo.lint_command,
    typecheckCommand: repo.typecheck_command,
    allowedPaths: repo.allowed_paths.join(', '),
    forbiddenPaths: repo.forbidden_paths.join(', '),
    sandboxImage: repo.sandbox_image,
    triggerLabel: project.trigger.label,
    readyStatus: project.trigger.ready_status,
    allowedRequesters: project.allowed_requesters.join(', '),
    specReview: project.statuses.spec_review,
    specApproved: project.statuses.spec_approved,
    inReview: project.statuses.in_review,
    needsHuman: project.statuses.needs_human,
    changesRequested: project.statuses.changes_requested,
    highRiskAreas: project.high_risk_areas.join(', '),
    maxConcurrentRuns: project.limits.max_concurrent_runs,
    maxCostUsdPerRun: project.limits.max_cost_usd_per_run,
    maxRunsPerDay: project.limits.max_runs_per_day,
    maxStageAttempts: project.limits.max_stage_attempts,
    gateReminderDays: project.limits.gate_reminder_days,
    gateStaleDays: project.limits.gate_stale_days,
    jiraBaseUrl: project.jira?.base_url ?? connections.jira.base_url,
    jiraBotEmail: project.jira?.bot_email ?? connections.jira.bot_email,
    jiraBotAccountId: project.jira?.bot_account_id ?? connections.jira.bot_account_id,
    githubAuthMode: project.github?.auth_mode ?? connections.github.auth_mode,
  };
}

export function projectToPublic(
  key: string,
  project: ProjectConfig,
  connections: ConnectionsFile,
  env: Record<string, string | undefined>,
): PublicProject {
  return {
    ...projectToOperator(key, project, connections),
    jiraTokenSet: secretSet(env, 'JIRA_API_TOKEN', key),
    jiraWebhookSecretSet: secretSet(env, 'JIRA_WEBHOOK_SECRET', key),
    githubPatSet: secretSet(env, 'GITHUB_PAT', key),
    githubWebhookSecretSet: secretSet(env, 'GITHUB_WEBHOOK_SECRET', key),
  };
}

export function operatorToProjects(projects: OperatorProject[]): ProjectsFile {
  const file: ProjectsFile = { projects: {} };
  for (const project of projects) {
    file.projects[project.key] = {
      repos: [
        {
          repo: project.repo,
          base_branch: project.baseBranch,
          test_command: project.testCommand,
          lint_command: project.lintCommand,
          typecheck_command: project.typecheckCommand,
          allowed_paths: list(project.allowedPaths),
          forbidden_paths: list(project.forbiddenPaths),
          sandbox_image: project.sandboxImage,
        },
      ],
      trigger: { label: project.triggerLabel, ready_status: project.readyStatus },
      allowed_requesters: list(project.allowedRequesters),
      limits: {
        max_concurrent_runs: project.maxConcurrentRuns,
        max_cost_usd_per_run: project.maxCostUsdPerRun,
        max_runs_per_day: project.maxRunsPerDay,
        max_stage_attempts: project.maxStageAttempts,
        gate_reminder_days: project.gateReminderDays,
        gate_stale_days: project.gateStaleDays,
      },
      statuses: {
        spec_review: project.specReview,
        spec_approved: project.specApproved,
        in_review: project.inReview,
        needs_human: project.needsHuman,
        changes_requested: project.changesRequested,
      },
      high_risk_areas: list(project.highRiskAreas),
      board: { id: project.boardId, name: project.boardName },
      jira: {
        base_url: project.jiraBaseUrl,
        bot_email: project.jiraBotEmail,
        bot_account_id: project.jiraBotAccountId,
      },
      github: { auth_mode: project.githubAuthMode },
    };
  }
  return projectsFileSchema.parse(file);
}

export function connectionsFromEnv(env: Record<string, string | undefined>): ConnectionsFile {
  return connectionsSchema.parse({
    jira: {
      base_url: env.JIRA_BASE_URL || 'https://example.atlassian.net',
      bot_email: env.JIRA_BOT_EMAIL || 'factory-bot@example.com',
      bot_account_id: env.JIRA_BOT_ACCOUNT_ID || 'bot',
    },
    github: {
      auth_mode: env.GITHUB_AUTH_MODE === 'app' ? 'app' : 'pat',
    },
  });
}

export async function loadConnections(
  file: string,
  env: Record<string, string | undefined>,
): Promise<ConnectionsFile> {
  try {
    const raw: unknown = parse(await readFile(file, 'utf8'));
    return connectionsSchema.parse(raw);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return connectionsFromEnv(env);
    }
    throw error;
  }
}

export function publicConfig(
  connections: ConnectionsFile,
  projects: ProjectsFile,
  env: Record<string, string | undefined>,
): PublicConfig {
  return {
    connections: {
      jira: {
        baseUrl: connections.jira.base_url,
        botEmail: connections.jira.bot_email,
        botAccountId: connections.jira.bot_account_id,
        tokenSet: Boolean(env.JIRA_API_TOKEN),
        webhookSecretSet: Boolean(env.JIRA_WEBHOOK_SECRET),
      },
      github: {
        authMode: connections.github.auth_mode,
        patSet: Boolean(env.GITHUB_PAT),
        webhookSecretSet: Boolean(env.GITHUB_WEBHOOK_SECRET),
      },
    },
    projects: Object.entries(projects.projects).map(([key, project]) =>
      projectToPublic(key, project, connections, env),
    ),
  };
}

export async function saveProjects(file: string, projects: ProjectsFile): Promise<void> {
  await writeFile(file, stringify(projects), 'utf8');
}

export async function saveConnections(file: string, connections: ConnectionsFile): Promise<void> {
  await writeFile(file, stringify(connections), 'utf8');
}

export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const index = line.indexOf('=');
    values[line.slice(0, index)] = line.slice(index + 1);
  }
  return values;
}

export async function patchEnvFile(
  file: string,
  updates: Record<string, string>,
): Promise<Record<string, string>> {
  let text = '';
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  const lines = text.length > 0 ? text.split('\n') : [];
  const seen = new Set<string>();
  const next = lines.map((line) => {
    const index = line.indexOf('=');
    if (index <= 0 || line.startsWith('#')) return line;
    const key = line.slice(0, index);
    if (!(key in updates)) return line;
    seen.add(key);
    return `${key}=${updates[key]}`;
  });
  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) next.push(`${key}=${value}`);
  }
  const body = `${next.filter((line, index) => line.length > 0 || index < next.length - 1).join('\n')}\n`;
  await writeFile(file, body.endsWith('\n') ? body : `${body}\n`, 'utf8');
  return parseEnvFile(body);
}

export async function overlayEnvFile(
  file: string,
  env: Record<string, string | undefined>,
): Promise<Record<string, string | undefined>> {
  try {
    const parsed = parseEnvFile(await readFile(file, 'utf8'));
    const next = { ...env };
    for (const [key, value] of Object.entries(parsed)) {
      if (value.length > 0) next[key] = value;
    }
    return next;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return env;
    throw error;
  }
}

export async function loadPublicConfig(
  projectsFile: string,
  connectionsFile: string,
  env: Record<string, string | undefined>,
): Promise<{ view: PublicConfig; projects: ProjectsFile; connections: ConnectionsFile }> {
  const projects = await loadProjects(projectsFile);
  const connections = await loadConnections(connectionsFile, env);
  return { view: publicConfig(connections, projects, env), projects, connections };
}

export function applyOperatorConfig(
  input: unknown,
  env: Record<string, string | undefined>,
): {
  config: OperatorConfig;
  projects: ProjectsFile;
  connections: ConnectionsFile;
  secrets: Record<string, string>;
  view: PublicConfig;
} {
  const config = operatorConfigSchema.parse(input);
  const projects = operatorToProjects(config.projects);
  const first = config.projects[0];
  if (!first) throw new Error('at least one project is required');
  const connections = connectionsSchema.parse({
    jira: {
      base_url: first.jiraBaseUrl || config.connections?.jira.baseUrl,
      bot_email: first.jiraBotEmail || config.connections?.jira.botEmail,
      bot_account_id: first.jiraBotAccountId || config.connections?.jira.botAccountId,
    },
    github: { auth_mode: first.githubAuthMode || config.connections?.github.authMode },
  });
  const secrets: Record<string, string> = {
    JIRA_BASE_URL: connections.jira.base_url,
    JIRA_BOT_EMAIL: connections.jira.bot_email,
    JIRA_BOT_ACCOUNT_ID: connections.jira.bot_account_id,
    GITHUB_AUTH_MODE: connections.github.auth_mode,
  };
  const jiraToken = config.connections?.jira.apiToken?.trim();
  const jiraSecret = config.connections?.jira.webhookSecret?.trim();
  const githubPat = config.connections?.github.pat?.trim();
  const githubSecret = config.connections?.github.webhookSecret?.trim();
  if (jiraToken) secrets.JIRA_API_TOKEN = jiraToken;
  if (jiraSecret) {
    if (jiraSecret.length < 8) throw new Error('Jira webhook secret must be at least 8 characters');
    secrets.JIRA_WEBHOOK_SECRET = jiraSecret;
  }
  if (githubPat) secrets.GITHUB_PAT = githubPat;
  if (githubSecret) secrets.GITHUB_WEBHOOK_SECRET = githubSecret;
  for (const project of config.projects) {
    const projectJiraToken = project.jiraApiToken?.trim();
    const projectJiraSecret = project.jiraWebhookSecret?.trim();
    const projectGithubPat = project.githubPat?.trim();
    const projectGithubSecret = project.githubWebhookSecret?.trim();
    if (projectJiraToken)
      secrets[projectSecretKey('JIRA_API_TOKEN', project.key)] = projectJiraToken;
    if (projectJiraSecret) {
      if (projectJiraSecret.length < 8) {
        throw new Error(`Jira webhook secret for ${project.key} must be at least 8 characters`);
      }
      secrets[projectSecretKey('JIRA_WEBHOOK_SECRET', project.key)] = projectJiraSecret;
    }
    if (projectGithubPat) secrets[projectSecretKey('GITHUB_PAT', project.key)] = projectGithubPat;
    if (projectGithubSecret) {
      secrets[projectSecretKey('GITHUB_WEBHOOK_SECRET', project.key)] = projectGithubSecret;
    }
  }
  const merged = { ...env, ...secrets };
  return {
    config,
    projects,
    connections,
    secrets,
    view: publicConfig(connections, projects, merged),
  };
}
