import { createHash } from 'node:crypto';
import type { FactoryStore } from '../ports/repository.js';
import type { RunQueue } from '../ports/queue.js';
import { verifySignature } from './signature.js';
import type { WebhookKind } from './classify.js';

export interface AcceptedWebhook {
  source: string;
  externalEventId: string;
  issueKey: string;
  kind: WebhookKind;
  actor: string;
  authorized: boolean;
  projectKnown: boolean;
}

export async function acceptWebhook(input: {
  raw: Buffer;
  signature: string | undefined;
  secret: string;
  event: AcceptedWebhook;
  store: FactoryStore;
  queue: RunQueue;
  maxBytes?: number;
}): Promise<{ status: number; ignored?: string }> {
  if (input.raw.byteLength > (input.maxBytes ?? 1_000_000))
    return { status: 413, ignored: 'body too large' };
  if (!verifySignature(input.secret, input.raw, input.signature))
    return { status: 401, ignored: 'bad signature' };
  if (input.event.kind === 'ignore') return { status: 200, ignored: 'ignored event' };
  const payloadHash = createHash('sha256').update(input.raw).digest('hex');
  const recorded = await input.store.recordWebhookEvent({
    source: input.event.source,
    externalEventId: input.event.externalEventId,
    payloadHash,
  });
  if (!recorded.inserted) return { status: 200, ignored: 'duplicate' };
  if (!input.event.projectKnown) return { status: 200, ignored: 'not configured' };
  if (!input.event.authorized) return { status: 200, ignored: 'not authorized' };
  const job =
    input.event.kind === 'cancel'
      ? 'run.cancel'
      : input.event.kind === 'trigger'
        ? 'run.start'
        : 'run.resume';
  await input.queue.enqueue({
    name: job,
    issueKey: input.event.issueKey,
    eventId: recorded.event.id,
    kind: input.event.kind,
  });
  await input.store.markWebhookProcessed(recorded.event.id);
  return { status: 200 };
}
