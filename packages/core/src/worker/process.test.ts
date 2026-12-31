import { describe, expect, it } from 'vitest';
import { MemoryFactoryStore, sampleBudget } from '../../../adapters/src/fakes/memory-store.js';
import { MemoryQueue } from '../../../adapters/src/fakes/support.js';
import { gateAction, processRunJob, sweepStuckRuns } from './process.js';

describe('worker processing', () => {
  it('drives an unlocked run, requeues a live lock, and flags cancel on shutdown', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'PROJ-3', jiraProject: 'PROJ' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
    });
    const queue = new MemoryQueue();
    const driven: string[] = [];
    const result = await processRunJob(
      { name: 'run.start', issueKey: 'PROJ-3', eventId: 'e1', kind: 'trigger' },
      {
        store,
        queue,
        workerId: 'w1',
        lockMs: 30_000,
        now: () => new Date('2026-01-01T00:00:00.000Z'),
        signal: new AbortController().signal,
        heartbeatMs: 60_000,
        drive: async (runId) => {
          driven.push(runId);
        },
      },
    );
    expect(result).toBe('driven');
    expect(driven).toEqual([run.id]);
    expect((await store.findRunById(run.id))?.lockedBy).toBeNull();

    await store.setLock(run.id, 'other', new Date('2026-01-01T00:01:00.000Z'));
    const locked = await processRunJob(
      { name: 'run.resume', issueKey: 'PROJ-3', eventId: 'e2', kind: 'resume' },
      {
        store,
        queue,
        workerId: 'w1',
        lockMs: 30_000,
        now: () => new Date('2026-01-01T00:00:30.000Z'),
        signal: new AbortController().signal,
        drive: async () => {
          throw new Error('should not drive');
        },
      },
    );
    expect(locked).toBe('locked');
    expect(queue.jobs).toHaveLength(1);

    const stopping = new AbortController();
    stopping.abort();
    await store.clearLock(run.id, 'other');
    const shutdown = await processRunJob(
      { name: 'run.resume', issueKey: 'PROJ-3', eventId: 'e3', kind: 'resume' },
      {
        store,
        queue,
        workerId: 'w1',
        lockMs: 30_000,
        now: () => new Date('2026-01-01T00:02:00.000Z'),
        signal: stopping.signal,
        drive: async () => {
          throw new Error('should not drive');
        },
      },
    );
    expect(shutdown).toBe('shutdown');
    expect((await store.findRunById(run.id))?.cancelRequested).toBe(true);
  });

  it('moves a needs-info run back to input check when info is provided', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'KAN-6', jiraProject: 'KAN' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      state: 'NEEDS_INFO',
    });
    const driven: string[] = [];
    const result = await processRunJob(
      { name: 'run.resume', issueKey: 'KAN-6', eventId: 'info-1', kind: 'info_provided' },
      {
        store,
        queue: new MemoryQueue(),
        workerId: 'w1',
        lockMs: 30_000,
        now: () => new Date('2026-01-01T00:00:00.000Z'),
        signal: new AbortController().signal,
        heartbeatMs: 60_000,
        drive: async (runId) => {
          driven.push(runId);
        },
      },
    );
    expect(result).toBe('driven');
    expect((await store.findRunById(run.id))?.state).toBe('INPUT_CHECK');
    expect(driven).toEqual([run.id]);
  });

  it('returns an approved run to build when post-spec questions are answered', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'KAN-6', jiraProject: 'KAN' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      state: 'NEEDS_INFO',
    });
    await store.appendEvent({
      runId: run.id,
      kind: 'spec_approved',
      eventType: 'SPEC_APPROVED',
      stage: 'AWAITING_SPEC_APPROVAL',
      actor: 'jira:human',
      payload: {},
      attempt: 1,
    });
    const result = await processRunJob(
      { name: 'run.resume', issueKey: 'KAN-6', eventId: 'info-2', kind: 'info_provided' },
      {
        store,
        queue: new MemoryQueue(),
        workerId: 'w1',
        lockMs: 30_000,
        now: () => new Date('2026-01-01T00:00:00.000Z'),
        signal: new AbortController().signal,
        heartbeatMs: 60_000,
        drive: async () => {},
      },
    );
    expect(result).toBe('driven');
    expect((await store.findRunById(run.id))?.state).toBe('BUILD_RUNNING');
  });

  it('applies a Jira spec approval before driving', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'KAN-6', jiraProject: 'KAN' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      state: 'AWAITING_SPEC_APPROVAL',
    });
    await processRunJob(
      { name: 'run.resume', issueKey: 'KAN-6', eventId: 'approve-1', kind: 'spec_approval' },
      {
        store,
        queue: new MemoryQueue(),
        workerId: 'w1',
        lockMs: 30_000,
        now: () => new Date('2026-01-01T00:00:00.000Z'),
        signal: new AbortController().signal,
        drive: async () => {},
      },
    );
    expect((await store.findRunById(run.id))?.state).toBe('BUILD_RUNNING');
  });

  it('creates the issue and run for a trigger before driving', async () => {
    const store = new MemoryFactoryStore();
    const queue = new MemoryQueue();
    const driven: string[] = [];
    const result = await processRunJob(
      { name: 'run.start', issueKey: 'KAN-6', eventId: 'evt-start', kind: 'trigger' },
      {
        store,
        queue,
        workerId: 'w1',
        lockMs: 30_000,
        now: () => new Date('2026-01-01T00:00:00.000Z'),
        signal: new AbortController().signal,
        heartbeatMs: 60_000,
        ensureStart: async (job) => {
          await store.insertIssue({
            jiraKey: job.issueKey,
            jiraProject: 'KAN',
            repo: 'org/backend',
            baseBranch: 'main',
          });
          const issue = await store.findIssueByKey(job.issueKey);
          if (!issue) throw new Error('issue missing');
          await store.insertRun({
            issueId: issue.id,
            type: 'initial',
            budgetLimits: sampleBudget,
            triggerEventId: job.eventId,
          });
        },
        drive: async (runId) => {
          driven.push(runId);
        },
      },
    );
    const issue = await store.findIssueByKey('KAN-6');
    const run = issue ? await store.findActiveRunByIssue(issue.id) : null;
    expect(result).toBe('driven');
    expect(issue?.repo).toBe('org/backend');
    expect(run?.triggerEventId).toBe('evt-start');
    expect(driven).toEqual([run?.id]);
  });

  it('clears the lock and rethrows when drive fails so the job can retry', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'PROJ-9', jiraProject: 'PROJ' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      state: 'SPEC_RUNNING',
    });
    await expect(
      processRunJob(
        { name: 'run.resume', issueKey: 'PROJ-9', eventId: 'e-fail', kind: 'resume' },
        {
          store,
          queue: new MemoryQueue(),
          workerId: 'w1',
          lockMs: 30_000,
          now: () => new Date('2026-01-01T00:00:00.000Z'),
          signal: new AbortController().signal,
          heartbeatMs: 60_000,
          drive: async () => {
            throw new Error('model unavailable');
          },
        },
      ),
    ).rejects.toThrow('model unavailable');
    const latest = await store.findRunById(run.id);
    expect(latest?.state).toBe('SPEC_RUNNING');
    expect(latest?.lockedBy).toBeNull();
  });

  it('enqueues a resume for a run whose lock has expired', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({ jiraKey: 'PROJ-4', jiraProject: 'PROJ' });
    const run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      state: 'BUILD_RUNNING',
    });
    await store.setLock(run.id, 'dead', new Date('2026-01-01T00:00:00.000Z'));
    const queue = new MemoryQueue();
    const count = await sweepStuckRuns(store, queue, new Date('2026-01-01T00:05:00.000Z'));
    expect(count).toBe(1);
    expect(queue.jobs[0]?.name).toBe('run.resume');
  });

  it('reminds and then marks a gate stale from the configured days', () => {
    const run = {
      state: 'AWAITING_SPEC_APPROVAL' as const,
      stateReason: null,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const day = 24 * 60 * 60 * 1000;
    expect(gateAction(run, new Date('2026-01-02T00:00:00.000Z'), 2 * day, 5 * day)).toBeNull();
    expect(gateAction(run, new Date('2026-01-03T00:00:00.000Z'), 2 * day, 5 * day)).toBe(
      'reminder_sent',
    );
    expect(
      gateAction(
        { ...run, stateReason: 'reminder' },
        new Date('2026-01-04T00:00:00.000Z'),
        2 * day,
        5 * day,
      ),
    ).toBeNull();
    expect(gateAction(run, new Date('2026-01-06T00:00:00.000Z'), 2 * day, 5 * day)).toBe(
      'mark_stale',
    );
  });
});
