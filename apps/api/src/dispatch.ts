import { createHash, timingSafeEqual } from 'node:crypto';
import type { PublicConfig } from '@factory/adapters';
import {
  RateLimiter,
  RUN_STATES,
  acceptWebhook,
  classifyJiraEvent,
  isRunningState,
  isTerminal,
  isWaitState,
  type ArtifactStore,
  type FactoryStore,
  type Issue,
  type Logger,
  type ProjectsFile,
  type Run,
  type RunQueue,
} from '@factory/core';
import { z } from 'zod';

const jiraSchema = z
  .object({
    webhookEvent: z.string(),
    timestamp: z.number().optional(),
    user: z.object({ accountId: z.string().optional() }).optional(),
    issue: z
      .object({
        key: z.string(),
        fields: z
          .object({
            labels: z.array(z.string()).optional(),
            status: z.object({ name: z.string() }).optional(),
          })
          .optional(),
      })
      .optional(),
    comment: z
      .object({
        id: z.string().optional(),
        body: z.string().optional(),
        author: z.object({ accountId: z.string().optional() }).optional(),
      })
      .optional(),
    changelog: z
      .object({
        items: z
          .array(
            z.object({
              field: z.string(),
              fromString: z.string().nullable().optional(),
              toString: z.string().nullable().optional(),
            }),
          )
          .optional(),
      })
      .optional(),
  })
  .passthrough();

const githubSchema = z
  .object({
    action: z.string().optional(),
    pull_request: z
      .object({
        merged: z.boolean().optional(),
        head: z.object({ ref: z.string() }).optional(),
      })
      .optional(),
  })
  .passthrough();

export interface ApiDeps {
  jiraSecret: string;
  githubSecret: string;
  adminToken: string;
  botAccountId: string;
  jiraSecrets?: Record<string, string>;
  githubSecrets?: Record<string, string>;
  projects: ProjectsFile;
  store: FactoryStore;
  queue: RunQueue;
  metrics: () => Promise<string>;
  artifacts?: ArtifactStore;
  commentOnIssue?: (issueKey: string, projectKey: string, body: string) => Promise<void>;
  config?: {
    load(): Promise<PublicConfig>;
    save(input: unknown): Promise<PublicConfig>;
  };
  maxBytes?: number;
  now?: () => number;
  logger?: Logger;
}

function json(status: number, value: unknown): ApiResult {
  return { status, body: JSON.stringify(value), contentType: 'application/json' };
}

function artifactContentType(kind: string): string {
  if (kind === 'input_report' || kind === 'test_report') return 'application/json';
  if (kind === 'diff') return 'text/x-diff';
  return 'text/plain; charset=utf-8';
}

async function withIssue(
  store: FactoryStore,
  run: Run,
): Promise<{ run: Run; issue: Issue | null }> {
  return { run, issue: await store.findIssueById(run.issueId) };
}

async function decideSpec(
  deps: ApiDeps,
  runId: string,
  decision: 'approve' | 'reject',
  raw: Buffer,
): Promise<ApiResult> {
  const run = await deps.store.findRunById(runId);
  if (!run) return { status: 404, body: 'not found', contentType: 'text/plain' };
  if (run.state !== 'AWAITING_SPEC_APPROVAL') {
    return { status: 409, body: 'run is not waiting for spec approval', contentType: 'text/plain' };
  }
  const issue = await deps.store.findIssueById(run.issueId);
  if (!issue) return { status: 404, body: 'not found', contentType: 'text/plain' };
  let comment = '';
  if (raw.byteLength > 0) {
    try {
      const parsed = JSON.parse(raw.toString('utf8')) as unknown;
      if (
        parsed &&
        typeof parsed === 'object' &&
        'comment' in parsed &&
        typeof parsed.comment === 'string'
      ) {
        comment = parsed.comment.trim();
      }
    } catch {
      return { status: 400, body: 'malformed', contentType: 'text/plain' };
    }
  }
  if (decision === 'reject' && !comment) {
    return { status: 400, body: 'comment required', contentType: 'text/plain' };
  }
  if (deps.commentOnIssue) {
    const body =
      decision === 'approve'
        ? comment || 'Spec approved from Turbine.'
        : `Spec rejected from Turbine.\n\n${comment}`;
    await deps.commentOnIssue(issue.jiraKey, issue.jiraProject, body);
  }
  await deps.queue.enqueue({
    name: 'run.resume',
    issueKey: issue.jiraKey,
    eventId: `operator-${decision}-${run.id}-${Date.now()}`,
    kind: decision === 'approve' ? 'spec_approval' : 'spec_rejection',
  });
  return {
    status: 202,
    body: decision === 'approve' ? 'approval queued' : 'rejection queued',
    contentType: 'text/plain',
  };
}

export interface ApiResult {
  status: number;
  body: string;
  contentType: string;
}

const limiters = new WeakMap<ApiDeps, RateLimiter>();

function limiterFor(deps: ApiDeps): RateLimiter {
  let limiter = limiters.get(deps);
  if (!limiter) {
    limiter = new RateLimiter(30, 60_000, deps.now ?? Date.now);
    limiters.set(deps, limiter);
  }
  return limiter;
}

function bearer(header: string | undefined, token: string): boolean {
  const presented = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  const left = Buffer.from(presented);
  const right = Buffer.from(token);
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

export async function dispatch(
  deps: ApiDeps,
  input: {
    method: string;
    url: string;
    headers: Record<string, string | undefined>;
    body: Buffer;
    remote: string;
  },
): Promise<ApiResult> {
  try {
    return await routeRequest(deps, input);
  } catch (error) {
    deps.logger?.error(
      {
        err: error instanceof Error ? error.message : 'unknown error',
        method: input.method,
        url: input.url,
      },
      'request failed',
    );
    return { status: 503, body: 'unavailable', contentType: 'text/plain' };
  }
}

async function routeRequest(
  deps: ApiDeps,
  input: {
    method: string;
    url: string;
    headers: Record<string, string | undefined>;
    body: Buffer;
    remote: string;
  },
): Promise<ApiResult> {
  const url = new URL(input.url, 'http://factory.local');
  const path = url.pathname;
  if (input.method === 'GET' && path === '/healthz') {
    return { status: 200, body: 'ok', contentType: 'text/plain' };
  }
  if (
    path.startsWith('/runs') ||
    path === '/metrics' ||
    path === '/overview' ||
    path === '/config' ||
    path.startsWith('/issues')
  ) {
    if (!bearer(input.headers.authorization, deps.adminToken)) {
      return { status: 401, body: 'unauthorized', contentType: 'text/plain' };
    }
  }
  if (input.method === 'GET' && path === '/metrics') {
    return { status: 200, body: await deps.metrics(), contentType: 'text/plain' };
  }
  if (input.method === 'GET' && path === '/overview') {
    const [issues, runs] = await Promise.all([deps.store.listIssues(), deps.store.listRuns()]);
    const counts = Object.fromEntries(RUN_STATES.map((state) => [state, 0])) as Record<
      string,
      number
    >;
    for (const run of runs) counts[run.state] = (counts[run.state] ?? 0) + 1;
    const issueById = new Map(issues.map((issue) => [issue.id, issue]));
    return json(200, {
      health: 'ok',
      counts,
      totals: {
        issues: issues.length,
        runs: runs.length,
        active: runs.filter((run) => !isTerminal(run.state)).length,
        running: runs.filter((run) => isRunningState(run.state)).length,
        waiting: runs.filter((run) => isWaitState(run.state)).length,
      },
      runs: runs.slice(0, 40).map((run) => ({ run, issue: issueById.get(run.issueId) ?? null })),
    });
  }
  if (input.method === 'GET' && path === '/issues') {
    return json(200, await deps.store.listIssues());
  }
  if (path === '/config') {
    if (!deps.config) {
      return { status: 503, body: 'config store unavailable', contentType: 'text/plain' };
    }
    if (input.method === 'GET') return json(200, await deps.config.load());
    if (input.method === 'PUT') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(input.body.toString('utf8')) as unknown;
      } catch {
        return { status: 400, body: 'malformed', contentType: 'text/plain' };
      }
      try {
        return json(200, await deps.config.save(parsed));
      } catch (error) {
        return {
          status: 400,
          body: error instanceof Error ? error.message : 'invalid config',
          contentType: 'text/plain',
        };
      }
    }
  }
  if (input.method === 'GET' && path === '/runs') {
    const key = url.searchParams.get('issue');
    const state = url.searchParams.get('state');
    if (key) {
      const issue = await deps.store.findIssueByKey(key);
      const runs = issue ? await deps.store.listRunsByIssue(issue.id) : [];
      return json(200, runs);
    }
    let runs = await deps.store.listRuns();
    if (state) runs = runs.filter((run) => run.state === state);
    const items = await Promise.all(runs.map((run) => withIssue(deps.store, run)));
    return json(200, items);
  }
  const runDetail = /^\/runs\/([^/]+)$/.exec(path);
  if (input.method === 'GET' && runDetail?.[1]) {
    const run = await deps.store.findRunById(runDetail[1]);
    if (!run) return { status: 404, body: 'not found', contentType: 'text/plain' };
    const issue = await deps.store.findIssueById(run.issueId);
    const [events, artifacts, feedback, snapshots, promptUsages] = await Promise.all([
      deps.store.listEvents(run.id),
      deps.store.listArtifactsByRun(run.id),
      deps.store.listFeedback(run.id),
      deps.store.listContextSnapshots(run.id),
      deps.store.listPromptUsages(run.id),
    ]);
    return json(200, { run, issue, events, artifacts, feedback, snapshots, promptUsages });
  }
  const artifactBody = /^\/runs\/([^/]+)\/artifacts\/([^/]+)$/.exec(path);
  if (input.method === 'GET' && artifactBody?.[1] && artifactBody[2]) {
    const run = await deps.store.findRunById(artifactBody[1]);
    if (!run) return { status: 404, body: 'not found', contentType: 'text/plain' };
    const artifacts = await deps.store.listArtifactsByRun(run.id);
    const artifact = artifacts.find((item) => item.id === artifactBody[2]);
    if (!artifact) return { status: 404, body: 'not found', contentType: 'text/plain' };
    if (!deps.artifacts) {
      return { status: 503, body: 'artifact store unavailable', contentType: 'text/plain' };
    }
    try {
      const content = await deps.artifacts.get(artifact.storagePath);
      return {
        status: 200,
        body: content.toString('utf8'),
        contentType: artifactContentType(artifact.kind),
      };
    } catch {
      return { status: 404, body: 'artifact bytes missing', contentType: 'text/plain' };
    }
  }
  const cancel = /^\/runs\/([^/]+)\/cancel$/.exec(path);
  if (input.method === 'POST' && cancel?.[1]) {
    await deps.store.requestCancel(cancel[1]);
    return { status: 202, body: 'cancel requested', contentType: 'text/plain' };
  }
  const resume = /^\/runs\/([^/]+)\/resume$/.exec(path);
  if (input.method === 'POST' && resume?.[1]) {
    const run = await deps.store.findRunById(resume[1]);
    if (!run) return { status: 404, body: 'not found', contentType: 'text/plain' };
    const issue = await deps.store.findIssueById(run.issueId);
    if (!issue) return { status: 404, body: 'not found', contentType: 'text/plain' };
    await deps.queue.enqueue({
      name: 'run.resume',
      issueKey: issue.jiraKey,
      eventId: `admin-resume-${run.id}-${Date.now()}`,
      kind: 'resume',
    });
    return { status: 202, body: 'resume queued', contentType: 'text/plain' };
  }
  const info = /^\/runs\/([^/]+)\/info$/.exec(path);
  if (input.method === 'POST' && info?.[1]) {
    const run = await deps.store.findRunById(info[1]);
    if (!run) return { status: 404, body: 'not found', contentType: 'text/plain' };
    if (run.state !== 'NEEDS_INFO') {
      return { status: 409, body: 'run is not waiting for info', contentType: 'text/plain' };
    }
    const issue = await deps.store.findIssueById(run.issueId);
    if (!issue) return { status: 404, body: 'not found', contentType: 'text/plain' };
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.body.toString('utf8')) as unknown;
    } catch {
      return { status: 400, body: 'malformed', contentType: 'text/plain' };
    }
    const answer =
      parsed &&
      typeof parsed === 'object' &&
      'answer' in parsed &&
      typeof parsed.answer === 'string'
        ? parsed.answer.trim()
        : '';
    if (!answer) return { status: 400, body: 'answer required', contentType: 'text/plain' };
    if (!deps.commentOnIssue) {
      return { status: 503, body: 'jira comment unavailable', contentType: 'text/plain' };
    }
    await deps.commentOnIssue(issue.jiraKey, issue.jiraProject, answer);
    await deps.queue.enqueue({
      name: 'run.resume',
      issueKey: issue.jiraKey,
      eventId: `operator-info-${run.id}-${Date.now()}`,
      kind: 'info_provided',
    });
    return { status: 202, body: 'info queued', contentType: 'text/plain' };
  }
  const approve = /^\/runs\/([^/]+)\/approve$/.exec(path);
  if (input.method === 'POST' && approve?.[1]) {
    return decideSpec(deps, approve[1], 'approve', input.body);
  }
  const reject = /^\/runs\/([^/]+)\/reject$/.exec(path);
  if (input.method === 'POST' && reject?.[1]) {
    return decideSpec(deps, reject[1], 'reject', input.body);
  }
  if (input.method === 'POST' && (path === '/webhooks/jira' || path === '/webhooks/github')) {
    const source = path.endsWith('jira') ? 'jira' : 'github';
    const signatureHeader = input.headers['x-hub-signature-256']
      ? 'x-hub-signature-256'
      : input.headers['x-hub-signature']
        ? 'x-hub-signature'
        : 'missing';
    deps.logger?.info(
      {
        source,
        remote: input.remote,
        bytes: input.body.byteLength,
        signatureHeader,
      },
      'webhook received',
    );
    if (!limiterFor(deps).allow(input.remote)) {
      deps.logger?.warn({ source, remote: input.remote }, 'webhook rate limited');
      return { status: 429, body: 'rate limited', contentType: 'text/plain' };
    }
    if (input.body.byteLength > (deps.maxBytes ?? 1_000_000)) {
      deps.logger?.warn({ source, bytes: input.body.byteLength }, 'webhook rejected');
      return { status: 413, body: 'body too large', contentType: 'text/plain' };
    }
    const secret = path.endsWith('jira') ? deps.jiraSecret : deps.githubSecret;
    const signature = webhookSignature(input.headers);
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.body.toString('utf8')) as unknown;
    } catch {
      const denied = await acceptWebhook({
        raw: input.body,
        signature,
        secret,
        event: {
          source,
          externalEventId: 'malformed',
          issueKey: '',
          kind: 'ignore',
          actor: 'unknown',
          authorized: false,
          projectKnown: false,
        },
        store: deps.store,
        queue: deps.queue,
        logger: deps.logger,
      });
      deps.logger?.warn({ source, status: denied.status === 401 ? 401 : 400 }, 'webhook malformed');
      return {
        status: denied.status === 401 ? 401 : 400,
        body: 'malformed',
        contentType: 'text/plain',
      };
    }
    if (path.endsWith('github')) return github(deps, input.body, signature, parsed);
    return jira(deps, input.body, signature, parsed);
  }
  return { status: 404, body: 'not found', contentType: 'text/plain' };
}

function webhookSignature(headers: Record<string, string | undefined>): string | undefined {
  return headers['x-hub-signature-256'] ?? headers['x-hub-signature'];
}

async function jira(
  deps: ApiDeps,
  raw: Buffer,
  signature: string | undefined,
  parsed: unknown,
): Promise<ApiResult> {
  const body = jiraSchema.safeParse(parsed);
  if (!body.success) {
    deps.logger?.warn({ source: 'jira' }, 'webhook malformed');
    return { status: 400, body: 'malformed', contentType: 'text/plain' };
  }
  const key = body.data.issue?.key ?? '';
  const projectKey = key.slice(0, key.lastIndexOf('-'));
  const project = deps.projects.projects[projectKey];
  const issue = key ? await deps.store.findIssueByKey(key) : null;
  const active = issue ? await deps.store.findActiveRunByIssue(issue.id) : null;
  const actor = body.data.comment?.author?.accountId ?? body.data.user?.accountId ?? 'unknown';
  const kind = classifyJiraEvent({
    webhookEvent: body.data.webhookEvent,
    labels: body.data.issue?.fields?.labels,
    status: body.data.issue?.fields?.status?.name,
    changelog: body.data.changelog?.items,
    commentBody: body.data.comment?.body,
    commentAuthor: body.data.comment?.author?.accountId,
    botAccountId: project?.jira?.bot_account_id ?? deps.botAccountId,
    triggerLabel: project?.trigger.label ?? 'factory',
    readyStatus: project?.trigger.ready_status ?? '',
    approvedStatus: project?.statuses.spec_approved ?? '',
    changesStatus: project?.statuses.changes_requested ?? '',
    runState: active?.state ?? null,
  });
  const authorized = Boolean(project && project.allowed_requesters.includes(actor));
  deps.logger?.info(
    {
      source: 'jira',
      issueKey: key,
      webhookEvent: body.data.webhookEvent,
      kind,
      actor,
      status: body.data.issue?.fields?.status?.name,
      labels: body.data.issue?.fields?.labels,
      changelog: (body.data.changelog?.items ?? []).map((item) => ({
        field: item.field,
        from: item.fromString,
        to: item.toString,
      })),
      projectKnown: Boolean(project),
      authorized,
      runState: active?.state ?? null,
    },
    'webhook classified',
  );
  const result = await acceptWebhook({
    raw,
    signature,
    secret: deps.jiraSecrets?.[projectKey] || deps.jiraSecret,
    event: {
      source: 'jira',
      externalEventId: body.data.comment?.id ?? createHash('sha256').update(raw).digest('hex'),
      issueKey: key,
      kind,
      actor,
      authorized,
      projectKnown: Boolean(project),
    },
    store: deps.store,
    queue: deps.queue,
    logger: deps.logger,
  });
  return { status: result.status, body: result.ignored ?? 'accepted', contentType: 'text/plain' };
}

async function github(
  deps: ApiDeps,
  raw: Buffer,
  signature: string | undefined,
  parsed: unknown,
): Promise<ApiResult> {
  const body = githubSchema.safeParse(parsed);
  if (!body.success) {
    deps.logger?.warn({ source: 'github' }, 'webhook malformed');
    return { status: 400, body: 'malformed', contentType: 'text/plain' };
  }
  const ref = body.data.pull_request?.head?.ref ?? '';
  const match = /^factory\/([A-Z][A-Z0-9]+-\d+)/.exec(ref);
  const projectKey = match?.[1]?.slice(0, match[1].lastIndexOf('-')) ?? '';
  deps.logger?.info(
    {
      source: 'github',
      issueKey: match?.[1] ?? '',
      action: body.data.action,
      ref,
      kind: match ? 'change_request' : 'ignore',
    },
    'webhook classified',
  );
  const result = await acceptWebhook({
    raw,
    signature,
    secret: deps.githubSecrets?.[projectKey] || deps.githubSecret,
    event: {
      source: 'github',
      externalEventId: createHash('sha256').update(raw).digest('hex'),
      issueKey: match?.[1] ?? '',
      kind: match ? 'change_request' : 'ignore',
      actor: 'github',
      authorized: Boolean(match),
      projectKnown: Boolean(match),
    },
    store: deps.store,
    queue: deps.queue,
    logger: deps.logger,
  });
  return { status: result.status, body: result.ignored ?? 'accepted', contentType: 'text/plain' };
}
