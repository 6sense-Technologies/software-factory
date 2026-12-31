import { createHash } from 'node:crypto';
import type { Logger } from '../ports/logger.js';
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
  logger?: Logger;
}): Promise<{ status: number; ignored?: string }> {
  const log = input.logger;
  const base = {
    source: input.event.source,
    issueKey: input.event.issueKey,
    kind: input.event.kind,
    actor: input.event.actor,
    projectKnown: input.event.projectKnown,
    authorized: input.event.authorized,
    hasSignature: Boolean(input.signature),
  };
  if (input.raw.byteLength > (input.maxBytes ?? 1_000_000)) {
    log?.warn({ ...base, bytes: input.raw.byteLength }, 'webhook rejected');
    return { status: 413, ignored: 'body too large' };
  }
  if (!verifySignature(input.secret, input.raw, input.signature)) {
    log?.warn({ ...base, reason: 'bad signature' }, 'webhook rejected');
    return { status: 401, ignored: 'bad signature' };
  }
  if (input.event.kind === 'ignore') {
    log?.info({ ...base, reason: 'ignored event' }, 'webhook ignored');
    return { status: 200, ignored: 'ignored event' };
  }
  const payloadHash = createHash('sha256').update(input.raw).digest('hex');
  const recorded = await input.store.recordWebhookEvent({
    source: input.event.source,
    externalEventId: input.event.externalEventId,
    payloadHash,
  });
  if (!recorded.inserted && recorded.event.processed) {
    log?.info({ ...base, reason: 'duplicate' }, 'webhook ignored');
    return { status: 200, ignored: 'duplicate' };
  }
  if (!recorded.inserted) {
    log?.warn(
      { ...base, eventId: recorded.event.id, reason: 'retry unprocessed' },
      'webhook retrying',
    );
  }
  if (!input.event.projectKnown) {
    await input.store.markWebhookProcessed(recorded.event.id);
    log?.warn({ ...base, eventId: recorded.event.id, reason: 'not configured' }, 'webhook ignored');
    return { status: 200, ignored: 'not configured' };
  }
  if (!input.event.authorized) {
    await input.store.markWebhookProcessed(recorded.event.id);
    log?.warn({ ...base, eventId: recorded.event.id, reason: 'not authorized' }, 'webhook ignored');
    return { status: 200, ignored: 'not authorized' };
  }
  const job =
    input.event.kind === 'cancel'
      ? 'run.cancel'
      : input.event.kind === 'trigger'
        ? 'run.start'
        : 'run.resume';
  try {
    await input.queue.enqueue({
      name: job,
      issueKey: input.event.issueKey,
      eventId: recorded.event.id,
      kind: input.event.kind,
    });
  } catch (error) {
    log?.error(
      {
        ...base,
        eventId: recorded.event.id,
        job,
        err: error instanceof Error ? error.message : 'enqueue failed',
      },
      'webhook enqueue failed',
    );
    throw error;
  }
  await input.store.markWebhookProcessed(recorded.event.id);
  log?.info({ ...base, eventId: recorded.event.id, job }, 'webhook accepted');
  return { status: 200 };
}
