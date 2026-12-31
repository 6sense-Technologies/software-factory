import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryArtifactStore } from '../../../packages/adapters/src/fakes/memory-artifacts.js';
import {
  MemoryFactoryStore,
  sampleBudget,
} from '../../../packages/adapters/src/fakes/memory-store.js';
import type { ProjectsFile, RunState } from '@factory/core';
import { bootNest } from './nest.js';

const projects: ProjectsFile = {
  projects: {
    PROJ: {
      repos: [
        {
          repo: 'org/backend',
          base_branch: 'main',
          test_command: 'pnpm test',
          lint_command: 'pnpm lint',
          typecheck_command: 'pnpm typecheck',
          allowed_paths: ['src/', 'test/'],
          forbidden_paths: ['.github/', 'infra/', '**/*.env*'],
          sandbox_image: 'factory-sandbox:node22',
        },
      ],
      trigger: { label: 'factory', ready_status: 'Ready for Factory' },
      allowed_requesters: ['human'],
      limits: {
        max_concurrent_runs: 2,
        max_cost_usd_per_run: 5,
        max_runs_per_day: 20,
        max_stage_attempts: 3,
        gate_reminder_days: 2,
        gate_stale_days: 5,
      },
      statuses: {
        spec_review: 'Spec Review',
        spec_approved: 'Spec Approved',
        in_review: 'In Review',
        needs_human: 'Needs Human',
        changes_requested: 'Changes Requested',
      },
      high_risk_areas: ['auth', 'payments', 'migrations', 'infra', 'secrets'],
    },
  },
};

const store = new MemoryFactoryStore();
const artifacts = new MemoryArtifactStore();
const jobs: string[] = [];

async function seedRun(input: {
  key: string;
  state: RunState;
  reason?: string;
  costUsd?: number;
  tokensIn?: number;
  tokensOut?: number;
  spec?: string;
  prUrl?: string;
}): Promise<void> {
  const issue = await store.insertIssue({
    jiraKey: input.key,
    jiraProject: 'PROJ',
    repo: 'org/backend',
    baseBranch: 'main',
    workBranch: `factory/${input.key}`,
  });
  if (input.prUrl) {
    await store.updateIssue(issue.id, { prUrl: input.prUrl, prNumber: 18 });
  }
  const run = await store.insertRun({
    issueId: issue.id,
    type: 'initial',
    state: input.state,
    stateReason: input.reason ?? null,
    budgetLimits: sampleBudget,
  });
  if (input.costUsd) {
    await store.addUsage(run.id, input.tokensIn ?? 1200, input.tokensOut ?? 800, input.costUsd);
  }
  await store.appendEvent({
    runId: run.id,
    kind: 'stage',
    eventType: 'STAGE_ENTERED',
    stage: input.state,
    actor: 'worker',
    fromState: 'RECEIVED',
    toState: input.state,
    payload: { demo: true },
  });
  if (input.spec) {
    const ref = await artifacts.put({
      issueKey: input.key,
      runId: run.id,
      kind: 'spec',
      version: 1,
      ext: 'md',
      content: Buffer.from(input.spec),
    });
    await store.insertArtifact({
      runId: run.id,
      issueId: issue.id,
      kind: 'spec',
      version: 1,
      storagePath: ref.storagePath,
      sha256: ref.sha256,
      sizeBytes: ref.sizeBytes,
    });
    if (input.state !== 'AWAITING_SPEC_APPROVAL' && input.state !== 'STALE') {
      await store.insertFeedback({
        runId: run.id,
        gate: 'spec',
        decision: 'approved',
        comment: 'Approved for build.',
        actor: 'human',
        specVersion: 1,
        specSha256: ref.sha256,
      });
    }
  }
}

await seedRun({
  key: 'PROJ-14',
  state: 'SPEC_RUNNING',
  costUsd: 0.42,
  tokensIn: 8200,
  tokensOut: 2100,
});
await seedRun({
  key: 'PROJ-15',
  state: 'AWAITING_SPEC_APPROVAL',
  reason: 'spec ready for review',
  costUsd: 0.88,
  spec: '# Spec\n\nAdd a health banner to the billing page.\n\n## Acceptance\n\n- Given a signed-in operator\n- When the billing page loads\n- Then the banner shows the current plan.\n',
});
await seedRun({
  key: 'PROJ-16',
  state: 'BUILD_RUNNING',
  costUsd: 1.64,
  tokensIn: 24000,
  tokensOut: 9100,
  spec: '# Spec\n\nRetry failed invoice webhooks with jitter.\n',
});
await seedRun({
  key: 'PROJ-17',
  state: 'NEEDS_HUMAN',
  reason: 'retries exhausted in TEST_RUNNING',
  costUsd: 3.1,
});
await seedRun({
  key: 'PROJ-18',
  state: 'AWAITING_MERGE',
  costUsd: 2.05,
  spec: '# Spec\n\nExpose invoice totals on the account page.\n',
  prUrl: 'https://github.com/org/backend/pull/18',
});
await seedRun({
  key: 'PROJ-11',
  state: 'DONE',
  costUsd: 1.22,
  spec: '# Spec\n\nLog factory run ids on outbound Jira comments.\n',
  prUrl: 'https://github.com/org/backend/pull/11',
});
await seedRun({
  key: 'PROJ-9',
  state: 'FAILED',
  reason: 'budget exceeded',
  costUsd: 5.01,
});
await seedRun({
  key: 'PROJ-12',
  state: 'STALE',
  reason: 'gate idle past gate_stale_days',
  costUsd: 0.77,
  spec: '# Spec\n\nArchive closed invoices after 90 days.\n',
});

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
const started = await bootNest(
  {
    jiraSecret: 'jira-secret',
    githubSecret: 'github-secret',
    adminToken: 'demo-admin-token',
    botAccountId: 'bot',
    projects,
    store,
    queue: {
      async enqueue(job) {
        jobs.push(job.eventId);
      },
    },
    metrics: async () =>
      [
        '# HELP factory_up Factory process health',
        '# TYPE factory_up gauge',
        'factory_up 1',
        `factory_demo_jobs ${jobs.length}`,
      ].join('\n'),
    artifacts,
  },
  { ready: async () => {} },
  Number(process.env.PORT ?? 3000),
  process.env.HOST || '127.0.0.1',
  { webRoot, skipDoctor: true },
);

if ('failed' in started) {
  process.stderr.write(`${started.failed}\n`);
  process.exit(1);
}

process.stdout.write(`demo api ${started.url}\nadmin token: demo-admin-token\n`);
