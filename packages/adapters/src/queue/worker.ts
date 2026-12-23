import { Worker } from 'bullmq';
import { processRunJob, type RunJob, type RunJobHandler } from '@factory/core';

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
  return { close: () => worker.close() };
}
