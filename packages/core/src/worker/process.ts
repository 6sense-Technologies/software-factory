import { specWasApproved } from '../context/approval.js';
import type { RunState } from '../domain/states.js';
import type { Run } from '../domain/types.js';
import { transition, type TransitionResult } from '../orchestrator/transition.js';
import type { FactoryStore } from '../ports/repository.js';
import type { RunJob, RunQueue } from '../ports/queue.js';

const retryTargets: readonly RunState[] = [
  'RECEIVED',
  'INPUT_CHECK',
  'SPEC_RUNNING',
  'BUILD_RUNNING',
  'TEST_RUNNING',
  'CI_RUNNING',
  'PR_OPENING',
];

export interface RunJobHandler {
  store: FactoryStore;
  queue: RunQueue;
  workerId: string;
  lockMs: number;
  now: () => Date;
  signal: AbortSignal;
  drive: (runId: string, signal: AbortSignal) => Promise<void>;
  heartbeatMs?: number;
  ensureStart?: (job: RunJob) => Promise<void>;
  applyEffects?: (run: Run, effects: TransitionResult['sideEffects']) => Promise<void>;
}

export async function processRunJob(
  job: RunJob,
  deps: RunJobHandler,
): Promise<'driven' | 'locked' | 'missing' | 'cancel-flagged' | 'shutdown'> {
  if (job.name === 'run.start') await deps.ensureStart?.(job);
  const issue = await deps.store.findIssueByKey(job.issueKey);
  if (!issue) return 'missing';
  let active = await deps.store.findActiveRunByIssue(issue.id);
  if (!active) return 'missing';
  if (job.kind === 'info_provided' && active.state === 'NEEDS_INFO') {
    const approved = specWasApproved(await deps.store.listEvents(active.id));
    const moved = await transition(
      active,
      {
        type: 'info_provided',
        actor: 'jira:human',
        reason: 'info provided',
        target: approved ? 'BUILD_RUNNING' : 'INPUT_CHECK',
      },
      deps.store,
    );
    active = moved.run;
    await deps.applyEffects?.(moved.run, moved.sideEffects);
  }
  if (job.kind === 'spec_approval' && active.state === 'AWAITING_SPEC_APPROVAL') {
    const moved = await transition(
      active,
      { type: 'spec_approved', actor: 'jira:human', reason: 'spec approved' },
      deps.store,
    );
    active = moved.run;
    await deps.applyEffects?.(moved.run, moved.sideEffects);
  }
  if (job.kind === 'spec_rejection' && active.state === 'AWAITING_SPEC_APPROVAL') {
    const moved = await transition(
      active,
      { type: 'spec_rejected', actor: 'jira:human', reason: 'spec rejected' },
      deps.store,
    );
    active = moved.run;
    await deps.applyEffects?.(moved.run, moved.sideEffects);
  }
  if ((job.kind === 'resume' || job.kind === 'retry') && active.state === 'NEEDS_HUMAN') {
    const moved = await transition(
      active,
      {
        type: 'retry',
        actor: 'human',
        reason: 'retried',
        target: await retryTarget(deps.store, active),
      },
      deps.store,
    );
    active = moved.run;
    await deps.applyEffects?.(moved.run, moved.sideEffects);
  }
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

async function retryTarget(store: FactoryStore, run: Run): Promise<RunState> {
  const events = await store.listEvents(run.id);
  const last = [...events].reverse().find((event) => event.toState === 'NEEDS_HUMAN');
  if (last?.fromState && retryTargets.includes(last.fromState)) return last.fromState;
  return 'SPEC_RUNNING';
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
