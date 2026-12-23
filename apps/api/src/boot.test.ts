import { signBody, type ProjectsFile } from '@factory/core';
import { MemoryFactoryStore } from '../../../packages/adapters/src/fakes/memory-store.js';
import { describe, expect, it } from 'vitest';
import { bootNest } from './nest.js';
import type { ApiDeps } from './dispatch.js';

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

function deps(): ApiDeps {
  return {
    jiraSecret: 'jira-secret',
    githubSecret: 'github-secret',
    adminToken: 'admin-token-value',
    botAccountId: 'bot',
    projects,
    store: new MemoryFactoryStore(),
    queue: { async enqueue() {} },
    metrics: async () => 'factory_up 1',
  };
}

describe('nest api', () => {
  it('refuses to listen when doctor fails', async () => {
    const started = await bootNest(
      deps(),
      {
        env: async () => {
          throw new Error('set DATABASE_URL');
        },
      },
      0,
    );
    expect(started).toEqual({ failed: 'FAIL env: set DATABASE_URL' });
  });

  it('answers health and a signed jira webhook', async () => {
    const started = await bootNest(deps(), { ready: async () => {} }, 0);
    if ('failed' in started) throw new Error(started.failed);
    try {
      const health = await fetch(`${started.url}/healthz`);
      expect(await health.text()).toBe('ok');
      const raw = Buffer.from(
        JSON.stringify({
          webhookEvent: 'jira:issue_updated',
          user: { accountId: 'human' },
          issue: { key: 'PROJ-1', fields: { status: { name: 'Ready for Factory' } } },
          changelog: { items: [{ field: 'status', toString: 'Ready for Factory' }] },
        }),
      );
      const response = await fetch(`${started.url}/webhooks/jira`, {
        method: 'POST',
        headers: {
          'x-hub-signature-256': signBody('jira-secret', raw),
          'content-type': 'application/json',
        },
        body: raw,
      });
      expect(response.status).toBe(200);
    } finally {
      await started.close();
    }
  });
});
