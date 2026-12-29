import { describe, expect, it } from 'vitest';
import type { ProjectConfig } from '../config/schema.js';
import { MemoryFactoryStore } from '../../../adapters/src/fakes/memory-store.js';
import { ensureTriggeredRun } from './start.js';

const project: ProjectConfig = {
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
};

describe('ensureTriggeredRun', () => {
  it('creates the issue and an initial run once', async () => {
    const store = new MemoryFactoryStore();
    await ensureTriggeredRun({
      store,
      issueKey: 'KAN-6',
      eventId: 'evt-1',
      project,
    });
    await ensureTriggeredRun({
      store,
      issueKey: 'KAN-6',
      eventId: 'evt-2',
      project,
    });
    const issue = await store.findIssueByKey('KAN-6');
    const runs = issue ? await store.listRunsByIssue(issue.id) : [];
    expect(issue?.repo).toBe('org/backend');
    expect(issue?.workBranch).toBe('factory/KAN-6');
    expect(runs).toHaveLength(1);
    expect(runs[0]?.triggerEventId).toBe('evt-1');
    expect(runs[0]?.budgetLimits.maxCostUsd).toBe(5);
    expect(runs[0]?.budgetLimits.maxTokens).toBe(500_000);
  });
});
