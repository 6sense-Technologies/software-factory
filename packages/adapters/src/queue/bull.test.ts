import { describe, expect, it } from 'vitest';
import { BullRunQueue } from './bull.js';

describe('bull queue', () => {
  it('uses the webhook event id as the job id', async () => {
    const added: Array<{ name: string; opts: { jobId: string; delay?: number } }> = [];
    const queue = new BullRunQueue({
      async add(name, _data, opts) {
        added.push({ name, opts });
      },
    });
    await queue.enqueue({
      name: 'run.start',
      issueKey: 'PROJ-1',
      eventId: 'evt-9',
      kind: 'trigger',
      delayMs: 50,
    });
    expect(added).toEqual([{ name: 'run.start', opts: { jobId: 'evt-9', delay: 50 } }]);
  });
});
