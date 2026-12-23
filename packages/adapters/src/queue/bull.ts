import type { RunJob, RunQueue } from '@factory/core';
import { Queue } from 'bullmq';

export interface JobAdder {
  add(name: string, data: RunJob, opts: { jobId: string; delay?: number }): Promise<unknown>;
}

export class BullRunQueue implements RunQueue {
  constructor(private readonly queue: JobAdder) {}

  async enqueue(job: RunJob): Promise<void> {
    await this.queue.add(job.name, job, {
      jobId: job.eventId,
      ...(job.delayMs ? { delay: job.delayMs } : {}),
    });
  }
}

export function createBullQueue(redisUrl: string): RunQueue {
  return new BullRunQueue(new Queue('factory', { connection: { url: redisUrl } }));
}
