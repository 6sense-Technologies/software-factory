import { Worker, type Job } from 'bullmq';
import {
  escalateFailedRun,
  isTerminal,
  isWaitState,
  processRunJob,
  type RunJob,
  type RunJobHandler,
} from '@factory/core';

export function startFactoryWorker(
  redisUrl: string,
  handler: RunJobHandler,
): { close: () => Promise<void> } {
  const worker = new Worker(
    'factory',
    async (job) => {
      await processRunJob(job.data as RunJob, handler);
    },
    { connection: { url: redisUrl } },
  );
  worker.on('ready', () => {
    handler.logger?.info({ workerId: handler.workerId }, 'worker ready');
  });
  worker.on('error', (error) => {
    handler.logger?.error({ err: error.message, workerId: handler.workerId }, 'worker redis error');
  });
  worker.on('failed', (job, error) => {
    void handleFailedJob(handler, job, error);
  });
  return { close: () => worker.close() };
}

async function handleFailedJob(
  handler: RunJobHandler,
  job: Job | undefined,
  error: Error,
): Promise<void> {
  const data = job?.data as RunJob | undefined;
  handler.logger?.error(
    {
      err: error.message,
      issueKey: data?.issueKey,
      job: data?.name,
      attemptsMade: job?.attemptsMade,
    },
    'worker job failed',
  );
  const attempts = job?.opts.attempts ?? 1;
  if (!job || job.attemptsMade < attempts || !data?.issueKey) return;
  try {
    const issue = await handler.store.findIssueByKey(data.issueKey);
    const run = issue ? await handler.store.findActiveRunByIssue(issue.id) : null;
    if (!run || isWaitState(run.state) || isTerminal(run.state)) return;
    const escalated = await escalateFailedRun(handler.store, run.id, error.message);
    handler.logger?.error(
      { issueKey: data.issueKey, runId: run.id, stage: escalated?.run.state },
      'run retries exhausted',
    );
    if (escalated && handler.applyEffects && escalated.sideEffects.length > 0) {
      await handler.applyEffects(escalated.run, escalated.sideEffects);
    }
  } catch (escalateError) {
    handler.logger?.error(
      {
        issueKey: data.issueKey,
        err: escalateError instanceof Error ? escalateError.message : 'escalate failed',
      },
      'run retries exhausted',
    );
  }
}
