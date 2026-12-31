import type { Logger, RunJob, RunQueue } from '@factory/core';
import { Queue } from 'bullmq';

export interface JobAdder {
  add(
    name: string,
    data: RunJob,
    opts: {
      jobId: string;
      delay?: number;
      attempts?: number;
      backoff?: { type: 'exponential' | 'fixed'; delay: number };
    },
  ): Promise<unknown>;
}

export class BullRunQueue implements RunQueue {
  constructor(private readonly queue: JobAdder) {}

  async enqueue(job: RunJob): Promise<void> {
    try {
      await this.queue.add(job.name, job, {
        jobId: job.eventId,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2_000 },
        ...(job.delayMs ? { delay: job.delayMs } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('already exists')) return;
      throw error;
    }
  }
}

export function createBullQueue(redisUrl: string, logger?: Logger): RunQueue {
  const queue = new Queue('factory', { connection: { url: redisUrl } });
  queue.on('error', (error) => {
    logger?.error({ err: error.message }, 'redis queue error');
  });
  return new BullRunQueue(queue);
}
