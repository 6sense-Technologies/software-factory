import type { Run } from '../domain/types.js';
import type { FactoryStore } from '../ports/repository.js';
import type { RunJob, RunQueue } from '../ports/queue.js';

export interface RunJobHandler {
  store: FactoryStore;
  queue: RunQueue;
  workerId: string;
  lockMs: number;
  now: () => Date;
  signal: AbortSignal;
  drive: (runId: string, signal: AbortSignal) => Promise<void>;
  heartbeatMs?: number;
}

export async function processRunJob(
  job: RunJob,
  deps: RunJobHandler,
): Promise<'driven' | 'locked' | 'missing' | 'cancel-flagged' | 'shutdown'> {
  const issue = await deps.store.findIssueByKey(job.issueKey);
  if (!issue) return 'missing';
  const active = await deps.store.findActiveRunByIssue(issue.id);
  if (!active) return 'missing';
  if (job.name === 'run.cancel') {
    await deps.store.requestCancel(active.id);
    return 'cancel-flagged';
  }
  if (deps.signal.aborted) {
    await deps.store.requestCancel(active.id);
    return 'shutdown';
  }
  const now = deps.now();
  if (
    active.lockedBy &&
    active.lockedBy !== deps.workerId &&
    active.lockExpiresAt &&
    active.lockExpiresAt > now
  ) {
    await deps.queue.enqueue({ ...job, delayMs: 1_000 });
    return 'locked';
  }
  const hold = () =>
    deps.store.setLock(active.id, deps.workerId, new Date(deps.now().getTime() + deps.lockMs));
  await hold();
  const timer = setInterval(() => {
    void hold();
  }, deps.heartbeatMs ?? 15_000);
  const onAbort = () => {
    void deps.store.requestCancel(active.id);
  };
  deps.signal.addEventListener('abort', onAbort);
  try {
    await deps.drive(active.id, deps.signal);
    return 'driven';
  } finally {
    clearInterval(timer);
    deps.signal.removeEventListener('abort', onAbort);
    await deps.store.clearLock(active.id, deps.workerId);
  }
}

export async function sweepStuckRuns(
  store: FactoryStore,
  queue: RunQueue,
  now: Date,
): Promise<number> {
  const stuck = await store.listStuckRuns(now);
  for (const run of stuck) {
    const issue = await store.findIssueById(run.issueId);
    if (!issue) continue;
    await queue.enqueue({
      name: 'run.resume',
      issueKey: issue.jiraKey,
      eventId: `sweep-${run.id}-${now.getTime()}`,
      kind: 'sweep',
    });
  }
  return stuck.length;
}

export function gateAction(
  run: Pick<Run, 'state' | 'stateReason' | 'updatedAt'>,
  now: Date,
  reminderMs: number,
  staleMs: number,
): 'reminder_sent' | 'mark_stale' | null {
  if (run.state !== 'AWAITING_SPEC_APPROVAL' && run.state !== 'AWAITING_MERGE') return null;
  const age = now.getTime() - run.updatedAt.getTime();
  if (age >= staleMs) return 'mark_stale';
  if (age >= reminderMs && run.stateReason !== 'reminder') return 'reminder_sent';
  return null;
}
