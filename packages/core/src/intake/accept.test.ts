import { describe, expect, it } from 'vitest';
import { signBody } from './signature.js';
import { acceptWebhook } from './accept.js';
import { MemoryFactoryStore } from '../../../adapters/src/fakes/memory-store.js';
import { MemoryQueue } from '../../../adapters/src/fakes/support.js';

const secret = 'test-secret';

function event(overrides: Partial<Parameters<typeof acceptWebhook>[0]['event']> = {}) {
  return {
    source: 'jira',
    externalEventId: 'evt-1',
    issueKey: 'PROJ-1',
    kind: 'trigger' as const,
    actor: 'human',
    authorized: true,
    projectKnown: true,
    ...overrides,
  };
}

describe('webhook intake', () => {
  it('rejects a bad signature, ignores replays, and enqueues an authorized trigger once', async () => {
    const raw = Buffer.from('{"webhookEvent":"jira:issue_updated"}');
    const store = new MemoryFactoryStore();
    const queue = new MemoryQueue();
    const denied = await acceptWebhook({
      raw,
      signature: 'sha256=nope',
      secret,
      event: event(),
      store,
      queue,
    });
    expect(denied.status).toBe(401);
    const ok = await acceptWebhook({
      raw,
      signature: signBody(secret, raw),
      secret,
      event: event(),
      store,
      queue,
    });
    const replay = await acceptWebhook({
      raw,
      signature: signBody(secret, raw),
      secret,
      event: event(),
      store,
      queue,
    });
    expect(ok.status).toBe(200);
    expect(replay.ignored).toBe('duplicate');
    expect(queue.jobs).toHaveLength(1);
    const unauthorized = await acceptWebhook({
      raw: Buffer.from('{"id":2}'),
      signature: signBody(secret, Buffer.from('{"id":2}')),
      secret,
      event: event({ externalEventId: 'evt-2', authorized: false }),
      store,
      queue,
    });
    expect(unauthorized.ignored).toBe('not authorized');
    expect(queue.jobs).toHaveLength(1);
  });

  it('retries an unprocessed webhook after the queue rejects the first enqueue', async () => {
    const raw = Buffer.from('{"webhookEvent":"jira:issue_updated"}');
    const store = new MemoryFactoryStore();
    let attempts = 0;
    const jobs: string[] = [];
    const queue = {
      async enqueue(job: { eventId: string }) {
        attempts += 1;
        if (attempts === 1) throw new Error('redis unavailable');
        jobs.push(job.eventId);
      },
    };
    await expect(
      acceptWebhook({
        raw,
        signature: signBody(secret, raw),
        secret,
        event: event(),
        store,
        queue,
      }),
    ).rejects.toThrow('redis unavailable');
    const retry = await acceptWebhook({
      raw,
      signature: signBody(secret, raw),
      secret,
      event: event(),
      store,
      queue,
    });
    expect(retry.status).toBe(200);
    expect(retry.ignored).toBeUndefined();
    expect(jobs).toHaveLength(1);
  });

  it('rejects an oversized body before the signature matters', async () => {
    const raw = Buffer.alloc(32);
    const result = await acceptWebhook({
      raw,
      signature: signBody(secret, raw),
      secret,
      event: event(),
      store: new MemoryFactoryStore(),
      queue: new MemoryQueue(),
      maxBytes: 8,
    });
    expect(result.status).toBe(413);
  });
});
