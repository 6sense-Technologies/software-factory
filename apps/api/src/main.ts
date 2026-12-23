import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DrizzleFactoryStore,
  FilesystemArtifactStore,
  PromMetrics,
  createBullQueue,
  createDb,
  doctorProbes,
  migrateDb,
  loadProjects,
  parseEnv,
} from '@factory/adapters';
import { formatDoctor, runDoctor } from '@factory/core';
import { bootNest } from './nest.js';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');

const report = await runDoctor(doctorProbes(process.env));
if (!report.ok) {
  process.stderr.write(`${formatDoctor(report)}\n`);
  process.exit(1);
}

const env = parseEnv(process.env);
const projects = await loadProjects(env.PROJECTS_FILE);
const { db } = createDb(env.DATABASE_URL);
await migrateDb(db);
const metrics = new PromMetrics();
const started = await bootNest(
  {
    jiraSecret: env.JIRA_WEBHOOK_SECRET,
    githubSecret: env.GITHUB_WEBHOOK_SECRET ?? '',
    adminToken: env.ADMIN_API_TOKEN,
    botAccountId: env.JIRA_BOT_ACCOUNT_ID ?? '',
    projects,
    store: new DrizzleFactoryStore(db),
    queue: createBullQueue(env.REDIS_URL),
    metrics: () => metrics.registry.metrics(),
    artifacts: new FilesystemArtifactStore(env.ARTIFACT_DIR),
  },
  { ready: async () => {} },
  Number(process.env.PORT ?? 3000),
  process.env.HOST || '127.0.0.1',
  { webRoot },
);

if ('failed' in started) {
  process.stderr.write(`${started.failed}\n`);
  process.exit(1);
}
