import {
  DrizzleFactoryStore,
  FilesystemArtifactStore,
  JiraClient,
  PinoLogger,
  PromMetrics,
  applyOperatorConfig,
  createBullQueue,
  createDb,
  doctorProbes,
  loadConnections,
  loadProjects,
  loadPublicConfig,
  overlayEnvFile,
  parseEnv,
  patchEnvFile,
  projectSecretKey,
  saveConnections,
  saveProjects,
} from '@factory/adapters';
import { formatDoctor, runDoctor } from '@factory/core';
import { bootNest } from './nest.js';

const envFile = process.env.ENV_FILE || '.env';
Object.assign(process.env, await overlayEnvFile(envFile, process.env));
const report = await runDoctor(doctorProbes(process.env));
if (!report.ok) {
  process.stderr.write(`${formatDoctor(report)}\n`);
  process.exit(1);
}

const env = parseEnv(process.env);
const projectsFile = env.PROJECTS_FILE;
const connectionsFile = process.env.CONNECTIONS_FILE || 'config/connections.yaml';
const loaded = await loadPublicConfig(projectsFile, connectionsFile, process.env);
const projects = loaded.projects;

function projectSecrets(
  keys: string[],
  kind: 'JIRA_WEBHOOK_SECRET' | 'GITHUB_WEBHOOK_SECRET',
): Record<string, string> {
  const secrets: Record<string, string> = {};
  for (const key of keys) {
    const value = process.env[projectSecretKey(kind, key)];
    if (value) secrets[key] = value;
  }
  return secrets;
}
const { db } = createDb(env.DATABASE_URL);
const metrics = new PromMetrics();
const logger = PinoLogger.create();
const api = {
  jiraSecret: env.JIRA_WEBHOOK_SECRET,
  githubSecret: env.GITHUB_WEBHOOK_SECRET ?? '',
  adminToken: env.ADMIN_API_TOKEN,
  botAccountId: env.JIRA_BOT_ACCOUNT_ID ?? '',
  jiraSecrets: projectSecrets(Object.keys(projects.projects), 'JIRA_WEBHOOK_SECRET'),
  githubSecrets: projectSecrets(Object.keys(projects.projects), 'GITHUB_WEBHOOK_SECRET'),
  projects,
  store: new DrizzleFactoryStore(db),
  queue: createBullQueue(env.REDIS_URL, logger),
  logger,
  metrics: () => metrics.registry.metrics(),
  artifacts: new FilesystemArtifactStore(env.ARTIFACT_DIR),
  async commentOnIssue(issueKey: string, projectKey: string, body: string) {
    const live = await overlayEnvFile(envFile, process.env);
    const latest = await loadProjects(projectsFile);
    const connections = await loadConnections(connectionsFile, live);
    const project = latest.projects[projectKey];
    if (!project) throw new Error(`project ${projectKey} is not configured`);
    const jira = new JiraClient({
      baseUrl: project.jira?.base_url ?? connections.jira.base_url,
      email: project.jira?.bot_email ?? connections.jira.bot_email,
      token:
        live[projectSecretKey('JIRA_API_TOKEN', projectKey)] ??
        live.JIRA_API_TOKEN ??
        env.JIRA_API_TOKEN ??
        '',
    });
    await jira.addComment(issueKey, body);
  },
  config: {
    async load() {
      const current = await loadPublicConfig(
        projectsFile,
        connectionsFile,
        await overlayEnvFile(envFile, process.env),
      );
      api.projects = current.projects;
      api.jiraSecrets = projectSecrets(
        Object.keys(current.projects.projects),
        'JIRA_WEBHOOK_SECRET',
      );
      api.githubSecrets = projectSecrets(
        Object.keys(current.projects.projects),
        'GITHUB_WEBHOOK_SECRET',
      );
      return current.view;
    },
    async save(input: unknown) {
      const applied = applyOperatorConfig(input, process.env);
      await saveProjects(projectsFile, applied.projects);
      await saveConnections(connectionsFile, applied.connections);
      await patchEnvFile(envFile, applied.secrets);
      Object.assign(process.env, applied.secrets);
      api.projects = applied.projects;
      api.jiraSecrets = projectSecrets(
        Object.keys(applied.projects.projects),
        'JIRA_WEBHOOK_SECRET',
      );
      api.githubSecrets = projectSecrets(
        Object.keys(applied.projects.projects),
        'GITHUB_WEBHOOK_SECRET',
      );
      api.botAccountId = applied.connections.jira.bot_account_id;
      if (applied.secrets.JIRA_WEBHOOK_SECRET) api.jiraSecret = applied.secrets.JIRA_WEBHOOK_SECRET;
      if (applied.secrets.GITHUB_WEBHOOK_SECRET) {
        api.githubSecret = applied.secrets.GITHUB_WEBHOOK_SECRET;
      }
      return applied.view;
    },
  },
};
const started = await bootNest(api, { ready: async () => {} }, Number(process.env.PORT ?? 3000));

if ('failed' in started) {
  process.stderr.write(`${started.failed}\n`);
  process.exit(1);
}
logger.info({ url: started.url }, 'api listening');

process.on('unhandledRejection', (reason) => {
  logger.error(
    { err: reason instanceof Error ? reason.message : 'unhandled rejection' },
    'api unhandled rejection',
  );
});
process.on('uncaughtException', (error) => {
  logger.error({ err: error.message }, 'api uncaught exception');
  process.exit(1);
});
