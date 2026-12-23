import { signBody, type ProjectsFile } from '@factory/core';
import {
  MemoryFactoryStore,
  sampleBudget,
} from '../../../packages/adapters/src/fakes/memory-store.js';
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

function deps(store = new MemoryFactoryStore()): ApiDeps & { jobs: string[] } {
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

  it('accepts the Jira X-Hub-Signature header', async () => {
    const api = deps();
    const raw = Buffer.from(
      JSON.stringify({
        webhookEvent: 'jira:issue_updated',
        user: { accountId: 'human' },
        issue: { key: 'PROJ-2', fields: { status: { name: 'Ready for Factory' } } },
        changelog: { items: [{ field: 'status', toString: 'Ready for Factory' }] },
      }),
    );
    const accepted = await dispatch(api, {
      method: 'POST',
      url: '/webhooks/jira',
      headers: { 'x-hub-signature': signBody('jira-secret', raw) },
      body: raw,
      remote: 'jira',
    });
    expect(accepted.status).toBe(200);
    expect(api.jobs).toHaveLength(1);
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

  it('lists runs, serves a run detail, and hides operator routes without a token', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'PROJ-3', jiraProject: 'PROJ' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
    });
    const api = deps(store);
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
    expect(overview.body).toContain('PROJ-3');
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
    expect(detail.body).toContain('PROJ-3');
    const projects = await dispatch(api, {
      method: 'GET',
      url: '/projects',
      headers: { authorization: 'Bearer admin-token-value' },
      body: Buffer.alloc(0),
      remote: '1',
    });
    expect(projects.body).toContain('org/backend');
  });
});
