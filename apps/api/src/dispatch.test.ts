import { signBody, type ProjectsFile } from '@factory/core';
import type { PublicConfig } from '@factory/adapters';
import {
  MemoryFactoryStore,
  sampleBudget,
} from '../../../packages/adapters/src/fakes/memory-store.js';
import { MemoryArtifactStore } from '../../../packages/adapters/src/fakes/memory-artifacts.js';
import { describe, expect, it } from 'vitest';
import { dispatch, type ApiDeps } from './dispatch.js';
import { listen } from './server.js';

const projects: ProjectsFile = {
  projects: {
    PROJ: {
      repos: [
        {
          repo: 'org/backend',
          base_branch: 'main',
          test_command: 'pnpm test',
          lint_command: 'pnpm test',
          typecheck_command: 'pnpm test',
          allowed_paths: ['src/'],
          forbidden_paths: [],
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
      high_risk_areas: ['auth'],
    },
  },
};

function deps(store = new MemoryFactoryStore()): ApiDeps & { jobs: string[] } & {
  config?: ApiDeps['config'];
} {
  const jobs: string[] = [];
  return {
    jiraSecret: 'jira-secret',
    githubSecret: 'github-secret',
    adminToken: 'admin-token-value',
    botAccountId: 'bot',
    projects,
    store,
    queue: {
      async enqueue(job) {
        jobs.push(job.eventId);
      },
    },
    metrics: async () => 'factory_up 1',
    jobs,
  };
}

describe('api dispatch', () => {
  it('rejects a bad signature, ignores a replay, and hides admin routes', async () => {
    const api = deps();
    const raw = Buffer.from(
      JSON.stringify({
        webhookEvent: 'jira:issue_updated',
        user: { accountId: 'human' },
        issue: {
          key: 'PROJ-1',
          fields: { labels: ['factory'], status: { name: 'Ready for Factory' } },
        },
        changelog: {
          items: [{ field: 'status', toString: 'Ready for Factory', fromString: 'Open' }],
        },
      }),
    );
    const denied = await dispatch(api, {
      method: 'POST',
      url: '/webhooks/jira',
      headers: { 'x-hub-signature-256': 'sha256=nope' },
      body: raw,
      remote: '1',
    });
    expect(denied.status).toBe(401);
    const accepted = await dispatch(api, {
      method: 'POST',
      url: '/webhooks/jira',
      headers: { 'x-hub-signature-256': signBody('jira-secret', raw) },
      body: raw,
      remote: '1',
    });
    const replay = await dispatch(api, {
      method: 'POST',
      url: '/webhooks/jira',
      headers: { 'x-hub-signature-256': signBody('jira-secret', raw) },
      body: raw,
      remote: '1',
    });
    expect(accepted.status).toBe(200);
    expect(replay.body).toBe('duplicate');
    expect(api.jobs).toHaveLength(1);
    const jiraHeader = await dispatch(api, {
      method: 'POST',
      url: '/webhooks/jira',
      headers: { 'x-hub-signature': signBody('jira-secret', raw) },
      body: raw,
      remote: '1',
    });
    expect(jiraHeader.status).toBe(200);
    expect(jiraHeader.body).toBe('duplicate');
    const hidden = await dispatch(api, {
      method: 'GET',
      url: '/metrics',
      headers: {},
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(hidden.status).toBe(401);
    const metrics = await dispatch(api, {
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(metrics.body).toContain('factory_up');
    const malformed = await dispatch(api, {
      method: 'POST',
      url: '/webhooks/jira',
      headers: { 'x-hub-signature-256': signBody('jira-secret', Buffer.from('{')) },
      body: Buffer.from('{'),
      remote: '2',
    });
    expect(malformed.status).toBe(400);
  });

  it('serves health and cancel over HTTP', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'PROJ-1', jiraProject: 'PROJ' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
    });
    const api = deps(store);
    const server = await listen(api, 0);
    try {
      const health = await fetch(`http://127.0.0.1:${server.port}/healthz`);
      expect(await health.text()).toBe('ok');
      const cancel = await fetch(`http://127.0.0.1:${server.port}/runs/${run.id}/cancel`, {
        method: 'POST',
        headers: { authorization: 'Bearer admin-token-value' },
      });
      expect(cancel.status).toBe(202);
      expect((await store.findRunById(run.id))?.cancelRequested).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('lists runs for the operator console and serves artifact bytes', async () => {
    const store = new MemoryFactoryStore();
    const artifacts = new MemoryArtifactStore();
    const issue = await store.insertIssue({
      jiraKey: 'PROJ-2',
      jiraProject: 'PROJ',
      repo: 'org/backend',
    });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
    });
    const stored = await artifacts.put({
      issueKey: 'PROJ-2',
      runId: run.id,
      kind: 'spec',
      version: 1,
      ext: 'md',
      content: Buffer.from('# Spec\n'),
    });
    const artifact = await store.insertArtifact({
      runId: run.id,
      issueId: issue.id,
      kind: 'spec',
      version: 1,
      storagePath: stored.storagePath,
      sha256: stored.sha256,
      sizeBytes: stored.sizeBytes,
    });
    const api = { ...deps(store), artifacts };
    const hidden = await dispatch(api, {
      method: 'GET',
      url: '/overview',
      headers: {},
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(hidden.status).toBe(401);
    const overview = await dispatch(api, {
      method: 'GET',
      url: '/overview',
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(overview.status).toBe(200);
    expect(overview.body).toContain('PROJ-2');
    const listed = await dispatch(api, {
      method: 'GET',
      url: '/runs',
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(listed.status).toBe(200);
    expect(listed.body).toContain(run.id);
    const detail = await dispatch(api, {
      method: 'GET',
      url: `/runs/${run.id}`,
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(detail.status).toBe(200);
    expect(detail.body).toContain(artifact.id);
    await store.insertPromptUsage({
      runId: run.id,
      stage: 'SPEC_RUNNING',
      prompt: 'spec',
      callIndex: 1,
      model: 'gpt-4.1-mini',
      estimatedInputTokens: 120,
      estimatedOutputTokens: 8000,
      actualInputTokens: 98,
      actualOutputTokens: 410,
      costUsd: 0.001,
    });
    const withUsage = await dispatch(api, {
      method: 'GET',
      url: `/runs/${run.id}`,
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(withUsage.body).toContain('"prompt":"spec"');
    expect(withUsage.body).toContain('"estimatedInputTokens":120');
    expect(withUsage.body).toContain('"actualInputTokens":98');
    const body = await dispatch(api, {
      method: 'GET',
      url: `/runs/${run.id}/artifacts/${artifact.id}`,
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(body.body).toBe('# Spec\n');
  });

  it('saves Jira and GitHub project setup without echoing secrets', async () => {
    const saved: unknown[] = [];
    const api = deps();
    api.config = {
      async load() {
        return {
          connections: {
            jira: {
              baseUrl: 'https://example.atlassian.net',
              botEmail: 'bot@example.com',
              botAccountId: 'bot',
              tokenSet: false,
              webhookSecretSet: true,
            },
            github: { authMode: 'pat', patSet: false, webhookSecretSet: true },
          },
          projects: [],
        } satisfies PublicConfig;
      },
      async save(input) {
        saved.push(input);
        return {
          connections: {
            jira: {
              baseUrl: 'https://acme.atlassian.net',
              botEmail: 'bot@acme.test',
              botAccountId: 'bot-1',
              tokenSet: true,
              webhookSecretSet: true,
            },
            github: { authMode: 'pat', patSet: true, webhookSecretSet: true },
          },
          projects: [
            {
              key: 'ACME',
              boardId: '42',
              boardName: 'Delivery',
              repo: 'acme/api',
              baseBranch: 'main',
              testCommand: 'pnpm test',
              lintCommand: 'pnpm lint',
              typecheckCommand: 'pnpm typecheck',
              allowedPaths: 'src/',
              forbiddenPaths: '',
              sandboxImage: 'factory-sandbox:node22',
              triggerLabel: 'factory',
              readyStatus: 'Ready',
              allowedRequesters: 'human',
              specReview: 'Spec Review',
              specApproved: 'Spec Approved',
              inReview: 'In Review',
              needsHuman: 'Needs Human',
              changesRequested: 'Changes Requested',
              highRiskAreas: 'auth',
              maxConcurrentRuns: 2,
              maxCostUsdPerRun: 5,
              maxRunsPerDay: 20,
              maxStageAttempts: 3,
              gateReminderDays: 2,
              gateStaleDays: 5,
              jiraBaseUrl: 'https://acme.atlassian.net',
              jiraBotEmail: 'bot@acme.test',
              jiraBotAccountId: 'bot-1',
              jiraTokenSet: true,
              jiraWebhookSecretSet: true,
              githubAuthMode: 'pat',
              githubPatSet: true,
              githubWebhookSecretSet: true,
            },
          ],
        };
      },
    };
    const hidden = await dispatch(api, {
      method: 'GET',
      url: '/config',
      headers: {},
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(hidden.status).toBe(401);
    const savedResponse = await dispatch(api, {
      method: 'PUT',
      url: '/config',
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.from(
        JSON.stringify({
          connections: {
            jira: { baseUrl: 'https://acme.atlassian.net', apiToken: 'secret-token' },
          },
        }),
      ),
      remote: '1',
    });
    expect(savedResponse.status).toBe(200);
    expect(savedResponse.body).toContain('acme/api');
    expect(savedResponse.body).not.toContain('secret-token');
    expect(saved).toHaveLength(1);
  });

  it('posts an answer and resumes a run that is waiting for information', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'KAN-6', jiraProject: 'KAN' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      state: 'NEEDS_INFO',
    });
    const comments: string[] = [];
    const api = deps(store);
    api.commentOnIssue = async (issueKey, projectKey, body) => {
      comments.push(`${projectKey}:${issueKey}:${body}`);
    };
    const missing = await dispatch(api, {
      method: 'POST',
      url: `/runs/${run.id}/info`,
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.from(JSON.stringify({ answer: '   ' })),
      remote: '1',
    });
    expect(missing.status).toBe(400);
    const accepted = await dispatch(api, {
      method: 'POST',
      url: `/runs/${run.id}/info`,
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.from(
        JSON.stringify({
          answer: 'Given a visitor, when they register, then an account is created.',
        }),
      ),
      remote: '1',
    });
    expect(accepted.status).toBe(202);
    expect(comments).toEqual([
      'KAN:KAN-6:Given a visitor, when they register, then an account is created.',
    ]);
    expect(api.jobs).toEqual([expect.stringMatching(/^operator-info-/)]);
  });

  it('queues spec approval and rejection from the operator API', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'KAN-6', jiraProject: 'KAN' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      state: 'AWAITING_SPEC_APPROVAL',
    });
    const comments: string[] = [];
    const api = deps(store);
    api.commentOnIssue = async (issueKey, projectKey, body) => {
      comments.push(`${projectKey}:${issueKey}:${body}`);
    };
    const approved = await dispatch(api, {
      method: 'POST',
      url: `/runs/${run.id}/approve`,
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.from(JSON.stringify({})),
      remote: '1',
    });
    expect(approved.status).toBe(202);
    const missing = await dispatch(api, {
      method: 'POST',
      url: `/runs/${run.id}/reject`,
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.from(JSON.stringify({ comment: '  ' })),
      remote: '1',
    });
    expect(missing.status).toBe(400);
    expect(comments[0]).toContain('Spec approved from Turbine.');
    expect(api.jobs).toEqual([expect.stringMatching(/^operator-approve-/)]);
  });

  it('returns 503 when enqueue fails so the webhook can be retried', async () => {
    const api = deps();
    api.queue = {
      async enqueue() {
        throw new Error('redis unavailable');
      },
    };
    const raw = Buffer.from(
      JSON.stringify({
        webhookEvent: 'jira:issue_updated',
        user: { accountId: 'human' },
        issue: {
          key: 'PROJ-1',
          fields: { labels: ['factory'], status: { name: 'Ready for Factory' } },
        },
        changelog: {
          items: [{ field: 'status', toString: 'Ready for Factory', fromString: 'Open' }],
        },
      }),
    );
    const failed = await dispatch(api, {
      method: 'POST',
      url: '/webhooks/jira',
      headers: { 'x-hub-signature-256': signBody('jira-secret', raw) },
      body: raw,
      remote: '1',
    });
    expect(failed.status).toBe(503);
    expect(failed.body).toBe('unavailable');
    api.queue = {
      async enqueue(job) {
        api.jobs.push(job.eventId);
      },
    };
    const retry = await dispatch(api, {
      method: 'POST',
      url: '/webhooks/jira',
      headers: { 'x-hub-signature-256': signBody('jira-secret', raw) },
      body: raw,
      remote: '1',
    });
    expect(retry.status).toBe(200);
    expect(api.jobs).toHaveLength(1);
  });
});
