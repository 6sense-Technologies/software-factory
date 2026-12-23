import {
  ActiveRunExistsError,
  ConcurrentModificationError,
  DuplicateIssueError,
  NotFoundError,
  type BudgetLimits,
} from '@factory/core';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from './client.js';
import { migrateDb } from './migrate.js';
import { DrizzleFactoryStore } from './repositories.js';

const budget: BudgetLimits = {
  maxCostUsd: 5,
  maxTokens: 1_000,
  maxStageWallMs: 60_000,
  maxAttempts: 3,
};

describe('postgres repositories', () => {
  let container: StartedPostgreSqlContainer;
  let sql: postgres.Sql;
  let store: DrizzleFactoryStore;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const created = createDb(container.getConnectionUri());
    sql = created.sql;
    await migrateDb(created.db);
    store = new DrizzleFactoryStore(created.db);
  }, 180_000);

  afterAll(async () => {
    await sql.end({ timeout: 5 });
    await container.stop();
  });

  it('stores an issue and rejects a duplicate jira key', async () => {
    const issue = await store.insertIssue({
      jiraKey: 'PROJ-1',
      jiraProject: 'PROJ',
      repo: 'org/backend',
      baseBranch: 'main',
    });
    expect(issue.status).toBe('active');
    expect(issue.currentSpecVersion).toBe(0);
    expect(await store.findIssueByKey('PROJ-1')).toMatchObject({ id: issue.id });
    await expect(
      store.insertIssue({ jiraKey: 'PROJ-1', jiraProject: 'PROJ' }),
    ).rejects.toBeInstanceOf(DuplicateIssueError);
  });

  it('allows only one non-terminal run per issue', async () => {
    const issue = await store.insertIssue({ jiraKey: 'PROJ-2', jiraProject: 'PROJ' });
    const first = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: budget,
    });
    await expect(
      store.insertRun({ issueId: issue.id, type: 'change', budgetLimits: budget }),
    ).rejects.toBeInstanceOf(ActiveRunExistsError);

    await store.commitTransition({
      runId: first.id,
      fromState: 'RECEIVED',
      toState: 'DONE',
      kind: 'merged',
      actor: 'system',
    });
    const second = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: budget,
      parentRunId: first.id,
    });
    expect(second.parentRunId).toBe(first.id);
    expect(await store.findActiveRunByIssue(issue.id)).toMatchObject({ id: second.id });
    expect(await store.countActiveRunsForProject('PROJ')).toBeGreaterThan(0);
  });

  it('rolls back the state update when the audit insert fails', async () => {
    const issue = await store.insertIssue({ jiraKey: 'PROJ-3', jiraProject: 'PROJ' });
    const run = await store.insertRun({ issueId: issue.id, type: 'initial', budgetLimits: budget });
    const actor = 'x'.repeat(201);
    await expect(
      store.commitTransition({
        runId: run.id,
        fromState: 'RECEIVED',
        toState: 'INPUT_CHECK',
        kind: 'start',
        actor,
      }),
    ).rejects.toThrow();
    const current = await store.findRunById(run.id);
    expect(current?.state).toBe('RECEIVED');
    const events = await store.listEvents(run.id);
    expect(events.map((event) => event.kind)).toEqual(['run_created']);
  });

  it('rejects a transition whose from-state is stale', async () => {
    const issue = await store.insertIssue({ jiraKey: 'PROJ-4', jiraProject: 'PROJ' });
    const run = await store.insertRun({ issueId: issue.id, type: 'resume', budgetLimits: budget });
    await store.commitTransition({
      runId: run.id,
      fromState: 'RECEIVED',
      toState: 'INPUT_CHECK',
      kind: 'start',
      actor: 'system',
      stateReason: 'webhook',
    });
    await expect(
      store.commitTransition({
        runId: run.id,
        fromState: 'RECEIVED',
        toState: 'FAILED',
        kind: 'fail',
        actor: 'system',
      }),
    ).rejects.toBeInstanceOf(ConcurrentModificationError);
    const events = await store.listEvents(run.id);
    expect(events.map((event) => event.kind)).toEqual(['run_created', 'start']);
    expect(events[1]?.fromState).toBe('RECEIVED');
    expect(events[1]?.toState).toBe('INPUT_CHECK');
    expect(events[1]?.eventType).toBe('STAGE_ENTERED');
  });

  it('records webhook idempotency, artifacts, feedback, locks, and stuck runs', async () => {
    const issue = await store.insertIssue({ jiraKey: 'PROJ-5', jiraProject: 'PROJ' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: budget,
      triggerEventId: 'evt-1',
    });
    const first = await store.recordWebhookEvent({
      source: 'jira',
      externalEventId: 'evt-1',
      payloadHash: 'abc',
    });
    const replay = await store.recordWebhookEvent({
      source: 'jira',
      externalEventId: 'evt-1',
      payloadHash: 'abc',
    });
    expect(first.inserted).toBe(true);
    expect(replay.inserted).toBe(false);
    expect(replay.event.id).toBe(first.event.id);
    await store.markWebhookProcessed(first.event.id);

    const artifact = await store.insertArtifact({
      runId: run.id,
      issueId: issue.id,
      kind: 'spec',
      version: 1,
      storagePath: 'artifacts/PROJ-5/spec-v1.md',
      sha256: 'deadbeef',
      sizeBytes: 12,
    });
    expect(await store.listArtifacts(issue.id, 'spec')).toEqual([
      expect.objectContaining({ id: artifact.id }),
    ]);

    await store.insertFeedback({
      runId: run.id,
      gate: 'spec',
      decision: 'approved',
      comment: 'ship it',
      actor: 'jira:acct',
    });
    expect(await store.listFeedback(run.id)).toHaveLength(1);

    const past = new Date(Date.now() - 60_000);
    await store.setLock(run.id, 'worker-a', past);
    const stuck = await store.listStuckRuns(new Date());
    expect(stuck.map((item) => item.id)).toContain(run.id);
    await store.clearLock(run.id, 'worker-a');
    const future = new Date(Date.now() + 60_000);
    await store.setLock(run.id, 'worker-b', future);
    const held = await store.listStuckRuns(new Date());
    expect(held.map((item) => item.id)).not.toContain(run.id);

    await store.requestCancel(run.id);
    const cancelled = await store.addUsage(run.id, 10, 4, 0.02);
    expect(cancelled.cancelRequested).toBe(true);
    expect(cancelled.tokensIn).toBe(10);
    expect(cancelled.costUsd).toBeCloseTo(0.02, 4);

    await expect(
      store.updateIssue('00000000-0000-0000-0000-000000000000', { repo: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const indexes = await sql<{ indexname: string }[]>`
      select indexname from pg_indexes
      where schemaname = 'public' and indexname = 'runs_one_active_per_issue'
    `;
    expect(indexes).toHaveLength(1);
  });
});
