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
