export type RunJobName = 'run.start' | 'run.resume' | 'run.cancel';

export interface RunJob {
  name: RunJobName;
  issueKey: string;
  eventId: string;
  kind: string;
  delayMs?: number;
}

export interface RunQueue {
  enqueue(job: RunJob): Promise<void>;
}
