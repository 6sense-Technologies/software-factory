import { specWasApproved } from '../context/approval.js';
import { isTerminal, isWaitState, type RunState } from '../domain/states.js';
import type { Run } from '../domain/types.js';
import { transition, type TransitionResult } from '../orchestrator/transition.js';
import type { Logger } from '../ports/logger.js';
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
  logger?: Logger;
}

export async function processRunJob(
  job: RunJob,
  deps: RunJobHandler,
): Promise<'driven' | 'locked' | 'missing' | 'cancel-flagged' | 'shutdown'> {
  deps.logger?.info(
    { issueKey: job.issueKey, job: job.name, kind: job.kind, eventId: job.eventId },
    'worker job received',
  );
  if (job.name === 'run.start') {
    try {
      await deps.ensureStart?.(job);
    } catch (error) {
      deps.logger?.error(
        {
          issueKey: job.issueKey,
          eventId: job.eventId,
          err: error instanceof Error ? error.message : 'start failed',
        },
        'worker start failed',
      );
      throw error;
    }
  }
  const issue = await deps.store.findIssueByKey(job.issueKey);
  if (!issue) {
    deps.logger?.warn({ issueKey: job.issueKey, job: job.name }, 'worker job missing issue');
    return 'missing';
  }
  let active = await deps.store.findActiveRunByIssue(issue.id);
  if (!active) {
    deps.logger?.warn(
      { issueKey: job.issueKey, job: job.name, issueId: issue.id },
      'worker job missing run',
    );
    return 'missing';
  }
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
    deps.logger?.info(
      { issueKey: job.issueKey, runId: active.id, lockedBy: active.lockedBy },
      'worker job locked',
    );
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
    deps.logger?.info(
      { issueKey: job.issueKey, runId: active.id, stage: active.state },
      'run drive started',
    );
    try {
      await deps.drive(active.id, deps.signal);
    } catch (error) {
      deps.logger?.error(
        {
          issueKey: job.issueKey,
          runId: active.id,
          stage: active.state,
          err: error instanceof Error ? error.message : 'drive failed',
        },
        'run drive failed',
      );
      throw error;
    }
    const finished = await deps.store.findRunById(active.id);
    deps.logger?.info(
      {
        issueKey: job.issueKey,
        runId: active.id,
        stage: finished?.state ?? active.state,
        result: 'driven',
      },
      'worker job finished',
    );
    return 'driven';
  } finally {
    clearInterval(timer);
    deps.signal.removeEventListener('abort', onAbort);
    await deps.store.clearLock(active.id, deps.workerId);
  }
}

export async function escalateFailedRun(
  store: FactoryStore,
  runId: string,
  reason: string,
): Promise<TransitionResult | null> {
  const latest = await store.findRunById(runId);
  if (!latest) return null;
  if (isWaitState(latest.state) || isTerminal(latest.state)) {
    return { run: latest, sideEffects: [] };
  }
  return transition(
    latest,
    { type: 'escalate', actor: 'system', reason: reason.slice(0, 300) },
    store,
  );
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
