import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  FilesystemArtifactStore,
  JiraClient,
  PinoLogger,
  PodmanSandbox,
  PromMetrics,
  createEmbeddingClient,
  createLlmClient,
  createBullQueue,
  createDb,
  createGithub,
  doctorProbes,
  githubInstallationToken,
  loadPricing,
  loadProjects,
  parseEnv,
  startFactoryWorker,
  GithubScm,
  LocalGitScm,
  DrizzleFactoryStore,
} from '@factory/adapters';
import { driveRun, formatDoctor, runDoctor } from '@factory/core';

const report = await runDoctor(doctorProbes(process.env));
if (!report.ok) {
  process.stderr.write(`${formatDoctor(report)}\n`);
  process.exit(1);
}

const env = parseEnv(process.env);
const projects = await loadProjects(env.PROJECTS_FILE);
const prices = await loadPricing(env.PRICING_FILE);
const { db } = createDb(env.DATABASE_URL);
const store = new DrizzleFactoryStore(db);
const logger = PinoLogger.create();
const metrics = new PromMetrics();
const llm = createLlmClient(env);
const embeddings = createEmbeddingClient(env);
const jira = new JiraClient({
  baseUrl: env.JIRA_BASE_URL ?? '',
  email: env.JIRA_BOT_EMAIL ?? '',
  token: env.JIRA_API_TOKEN ?? '',
});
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
const octokit = createGithub(token);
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
  drive: async (runId) => {
    const run = await store.findRunById(runId);
    const issue = run ? await store.findIssueById(run.issueId) : null;
    if (!run || !issue?.repo) throw new Error(`run ${runId} has no repository`);
    const project = projects.projects[issue.jiraProject];
    if (!project) throw new Error(`project ${issue.jiraProject} is not configured`);
    const jiraIssue = await jira.getIssue(issue.jiraKey);
    const repo = project.repos[0];
    if (!repo) throw new Error(`project ${issue.jiraProject} has no repo`);
    const scm = new GithubScm(
      new LocalGitScm(path.join(workRoot, issue.jiraKey), `https://github.com/${repo.repo}.git`),
      octokit,
    );
    metrics.increment('factory_runs_started', { project: issue.jiraProject });
    await driveRun(runId, {
      llm,
      embeddings,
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
      jira,
      statuses: project.statuses,
      workspaceDir: path.join(workRoot, issue.jiraKey),
      secretValues: [env.ANTHROPIC_API_KEY ?? '', env.OPENAI_API_KEY ?? '', token].filter(
        (value) => value.length >= 8,
      ),
    });
  },
});

process.once('SIGTERM', () => {
  shutdown.abort();
  void worker.close().then(() => process.exit(0));
});
