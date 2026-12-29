import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  FilesystemArtifactStore,
  JiraClient,
  PinoLogger,
  PodmanSandbox,
  PromMetrics,
  createLlmClient,
  createBullQueue,
  createDb,
  createGithub,
  doctorProbes,
  githubInstallationToken,
  loadConnections,
  loadPricing,
  loadProjects,
  overlayEnvFile,
  parseEnv,
  projectSecretKey,
  startFactoryWorker,
  GithubScm,
  LocalGitScm,
  DrizzleFactoryStore,
} from '@factory/adapters';
import {
  applyRunEffects,
  driveRun,
  ensureTriggeredRun,
  formatDoctor,
  runDoctor,
} from '@factory/core';

const envFile = process.env.ENV_FILE || '.env';
Object.assign(process.env, await overlayEnvFile(envFile, process.env));
const report = await runDoctor(doctorProbes(process.env));
if (!report.ok) {
  process.stderr.write(`${formatDoctor(report)}\n`);
  process.exit(1);
}

const env = parseEnv(process.env);
const prices = await loadPricing(env.PRICING_FILE);
const { db } = createDb(env.DATABASE_URL);
const store = new DrizzleFactoryStore(db);
const logger = PinoLogger.create();
const metrics = new PromMetrics();
const llm = createLlmClient(env);
const sandbox = new PodmanSandbox();
const artifacts = new FilesystemArtifactStore(env.ARTIFACT_DIR);
const token =
  env.GITHUB_AUTH_MODE === 'app'
    ? await githubInstallationToken({
        appId: env.GITHUB_APP_ID ?? '',
        privateKey: env.GITHUB_APP_PRIVATE_KEY ?? '',
        installationId: env.GITHUB_INSTALLATION_ID ?? '',
      })
    : (env.GITHUB_PAT ?? '');
const workRoot = path.resolve('workspaces');
await mkdir(workRoot, { recursive: true });
const queue = createBullQueue(env.REDIS_URL);
const shutdown = new AbortController();
const worker = startFactoryWorker(env.REDIS_URL, {
  store,
  queue,
  workerId: `worker-${process.pid}`,
  lockMs: 60_000,
  now: () => new Date(),
  signal: shutdown.signal,
  heartbeatMs: 15_000,
  ensureStart: async (job) => {
    const latest = await loadProjects(env.PROJECTS_FILE);
    const split = job.issueKey.lastIndexOf('-');
    const projectKey = split > 0 ? job.issueKey.slice(0, split) : '';
    const project = latest.projects[projectKey];
    if (!project) throw new Error(`project ${projectKey} is not configured`);
    await ensureTriggeredRun({
      store,
      issueKey: job.issueKey,
      eventId: job.eventId,
      project,
    });
  },
  applyEffects: async (run, effects) => {
    const issue = await store.findIssueById(run.issueId);
    if (!issue?.repo) return;
    const live = await overlayEnvFile(envFile, process.env);
    const latest = await loadProjects(env.PROJECTS_FILE);
    const connections = await loadConnections(
      process.env.CONNECTIONS_FILE || 'config/connections.yaml',
      live,
    );
    const project = latest.projects[issue.jiraProject];
    if (!project) return;
    const liveJira = new JiraClient({
      baseUrl: project.jira?.base_url ?? connections.jira.base_url,
      email: project.jira?.bot_email ?? connections.jira.bot_email,
      token:
        live[projectSecretKey('JIRA_API_TOKEN', issue.jiraProject)] ??
        live.JIRA_API_TOKEN ??
        env.JIRA_API_TOKEN ??
        '',
    });
    const repo = project.repos[0];
    const authMode = project.github?.auth_mode ?? connections.github.auth_mode;
    const liveToken =
      authMode === 'pat'
        ? (live[projectSecretKey('GITHUB_PAT', issue.jiraProject)] ?? live.GITHUB_PAT ?? token)
        : token;
    await applyRunEffects(run, effects, {
      llm,
      sandbox,
      scm: new GithubScm(
        new LocalGitScm(
          path.join(workRoot, issue.jiraKey),
          `https://github.com/${repo?.repo ?? 'org/repo'}.git`,
          liveToken,
        ),
        createGithub(liveToken),
      ),
      artifacts,
      logger: logger.child({ runId: run.id, issueKey: issue.jiraKey, stage: run.state }),
      modelStrong: env.LLM_MODEL_STRONG ?? '',
      modelCheap: env.LLM_MODEL_CHEAP ?? '',
      prices,
      project,
      issue: await liveJira.getIssue(issue.jiraKey),
      store,
      jira: liveJira,
      statuses: project.statuses,
      workspaceDir: path.join(workRoot, issue.jiraKey),
      secretValues: [env.ANTHROPIC_API_KEY ?? '', env.OPENAI_API_KEY ?? '', liveToken].filter(
        (value) => value.length >= 8,
      ),
    });
  },
  drive: async (runId) => {
    const run = await store.findRunById(runId);
    const issue = run ? await store.findIssueById(run.issueId) : null;
    if (!run || !issue?.repo) throw new Error(`run ${runId} has no repository`);
    const live = await overlayEnvFile(envFile, process.env);
    const latest = await loadProjects(env.PROJECTS_FILE);
    const connections = await loadConnections(
      process.env.CONNECTIONS_FILE || 'config/connections.yaml',
      live,
    );
    const project = latest.projects[issue.jiraProject];
    if (!project) throw new Error(`project ${issue.jiraProject} is not configured`);
    const liveJira = new JiraClient({
      baseUrl: project.jira?.base_url ?? connections.jira.base_url,
      email: project.jira?.bot_email ?? connections.jira.bot_email,
      token:
        live[projectSecretKey('JIRA_API_TOKEN', issue.jiraProject)] ??
        live.JIRA_API_TOKEN ??
        env.JIRA_API_TOKEN ??
        '',
    });
    const jiraIssue = await liveJira.getIssue(issue.jiraKey);
    const repo = project.repos[0];
    if (!repo) throw new Error(`project ${issue.jiraProject} has no repo`);
    const authMode = project.github?.auth_mode ?? connections.github.auth_mode;
    const liveToken =
      authMode === 'pat'
        ? (live[projectSecretKey('GITHUB_PAT', issue.jiraProject)] ?? live.GITHUB_PAT ?? token)
        : token;
    const scm = new GithubScm(
      new LocalGitScm(
        path.join(workRoot, issue.jiraKey),
        `https://github.com/${repo.repo}.git`,
        liveToken,
      ),
      createGithub(liveToken),
    );
    metrics.increment('factory_runs_started', { project: issue.jiraProject });
    await driveRun(runId, {
      llm,
      sandbox,
      scm,
      artifacts,
      logger: logger.child({ runId, issueKey: issue.jiraKey, stage: run.state }),
      modelStrong: env.LLM_MODEL_STRONG ?? '',
      modelCheap: env.LLM_MODEL_CHEAP ?? '',
      prices,
      project,
      issue: jiraIssue,
      store,
      jira: liveJira,
      statuses: project.statuses,
      workspaceDir: path.join(workRoot, issue.jiraKey),
      secretValues: [env.ANTHROPIC_API_KEY ?? '', env.OPENAI_API_KEY ?? '', liveToken].filter(
        (value) => value.length >= 8,
      ),
    });
  },
});

process.once('SIGTERM', () => {
  shutdown.abort();
  void worker.close().then(() => process.exit(0));
});
