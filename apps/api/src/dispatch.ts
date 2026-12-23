import { createHash, timingSafeEqual } from 'node:crypto';
import {
  RateLimiter,
  RUN_STATES,
  RUNNING_STATES,
  WAIT_STATES,
  acceptWebhook,
  classifyJiraEvent,
  isTerminal,
  type ArtifactStore,
  type FactoryStore,
  type Issue,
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
  projects: ProjectsFile;
  store: FactoryStore;
  queue: RunQueue;
  metrics: () => Promise<string>;
  artifacts?: ArtifactStore;
  maxBytes?: number;
  now?: () => number;
}

export interface ApiResult {
  status: number;
  body: string;
  contentType: string;
}

const ADMIN_PREFIXES = ['/runs', '/metrics', '/overview', '/projects', '/issues'];
const ATTENTION_STATES = new Set(['NEEDS_HUMAN', 'NEEDS_INFO', 'STALE', 'FAILED']);

function json(status: number, value: unknown): ApiResult {
  return { status, body: JSON.stringify(value), contentType: 'application/json' };
}

function text(status: number, body: string): ApiResult {
  return { status, body, contentType: 'text/plain' };
}

function isAdminPath(path: string): boolean {
  return ADMIN_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

async function withIssue(
  store: FactoryStore,
  run: Run,
): Promise<
  Run & {
    issue: Pick<
      Issue,
      | 'id'
      | 'jiraKey'
      | 'jiraProject'
      | 'repo'
      | 'prUrl'
      | 'prNumber'
      | 'status'
      | 'workBranch'
      | 'baseBranch'
    > | null;
  }
> {
  const issue = await store.findIssueById(run.issueId);
  return {
    ...run,
    issue: issue
      ? {
          id: issue.id,
          jiraKey: issue.jiraKey,
          jiraProject: issue.jiraProject,
          repo: issue.repo,
          prUrl: issue.prUrl,
          prNumber: issue.prNumber,
          status: issue.status,
          workBranch: issue.workBranch,
          baseBranch: issue.baseBranch,
        }
      : null,
  };
}

async function listRunSummaries(
  store: FactoryStore,
): Promise<Array<Awaited<ReturnType<typeof withIssue>>>> {
  const runs = await store.listRunsInStates(RUN_STATES);
  const summaries = await Promise.all(runs.map((run) => withIssue(store, run)));
  return summaries.sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime());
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
  const url = new URL(input.url, 'http://factory.local');
  const path = url.pathname;
  if (input.method === 'OPTIONS') {
    return { status: 204, body: '', contentType: 'text/plain' };
  }
  if (input.method === 'GET' && path === '/healthz') {
    return { status: 200, body: 'ok', contentType: 'text/plain' };
  }
  if (isAdminPath(path)) {
    if (!bearer(input.headers.authorization, deps.adminToken)) {
      return { status: 401, body: 'unauthorized', contentType: 'text/plain' };
    }
  }
  if (input.method === 'GET' && path === '/metrics') {
    return { status: 200, body: await deps.metrics(), contentType: 'text/plain' };
  }
  if (input.method === 'GET' && path === '/projects') {
    return json(200, deps.projects);
  }
  if (input.method === 'GET' && path === '/overview') {
    const runs = await listRunSummaries(deps.store);
    const counts: Record<string, number> = {};
    for (const state of RUN_STATES) counts[state] = 0;
    let running = 0;
    let waiting = 0;
    let attention = 0;
    let costUsd = 0;
    for (const run of runs) {
      counts[run.state] = (counts[run.state] ?? 0) + 1;
      costUsd += run.costUsd;
      if ((RUNNING_STATES as readonly string[]).includes(run.state)) running += 1;
      if ((WAIT_STATES as readonly string[]).includes(run.state)) waiting += 1;
      if (ATTENTION_STATES.has(run.state)) attention += 1;
    }
    return json(200, {
      counts,
      running,
      waiting,
      attention,
      costUsd,
      total: runs.length,
      runs: runs.slice(0, 80),
    });
  }
  const issuePath = /^\/issues\/([^/]+)$/.exec(path);
  if (input.method === 'GET' && issuePath?.[1]) {
    const issue = await deps.store.findIssueByKey(decodeURIComponent(issuePath[1]));
    if (!issue) return text(404, 'not found');
    const runs = await deps.store.listRunsByIssue(issue.id);
    return json(200, { issue, runs });
  }
  if (input.method === 'GET' && path === '/runs') {
    const key = url.searchParams.get('issue');
    if (key) {
      const issue = await deps.store.findIssueByKey(key);
      const runs = issue ? await deps.store.listRunsByIssue(issue.id) : [];
      return json(200, runs);
    }
    return json(200, await listRunSummaries(deps.store));
  }
  const runDetail = /^\/runs\/([^/]+)$/.exec(path);
  if (input.method === 'GET' && runDetail?.[1]) {
    const run = await deps.store.findRunById(runDetail[1]);
    if (!run) return text(404, 'not found');
    const issue = await deps.store.findIssueById(run.issueId);
    const [events, artifacts, feedback, snapshots, siblings] = await Promise.all([
      deps.store.listEvents(run.id),
      deps.store.listArtifactsByRun(run.id),
      deps.store.listFeedback(run.id),
      deps.store.listContextSnapshots(run.id),
      issue ? deps.store.listRunsByIssue(issue.id) : Promise.resolve([]),
    ]);
    return json(200, { run, issue, events, artifacts, feedback, snapshots, siblings });
  }
  const artifactContent = /^\/runs\/([^/]+)\/artifacts\/([^/]+)$/.exec(path);
  if (input.method === 'GET' && artifactContent?.[1] && artifactContent[2]) {
    const run = await deps.store.findRunById(artifactContent[1]);
    if (!run) return text(404, 'not found');
    const artifacts = await deps.store.listArtifactsByRun(run.id);
    const artifact = artifacts.find((item) => item.id === artifactContent[2]);
    if (!artifact) return text(404, 'not found');
    if (!deps.artifacts) return text(503, 'artifact store unavailable');
    try {
      const bytes = await deps.artifacts.get(artifact.storagePath);
      const content = bytes.toString('utf8');
      return json(200, { artifact, content });
    } catch {
      return text(404, 'artifact bytes missing');
    }
  }
  const cancel = /^\/runs\/([^/]+)\/cancel$/.exec(path);
  if (input.method === 'POST' && cancel?.[1]) {
    const run = await deps.store.findRunById(cancel[1]);
    if (!run) return text(404, 'not found');
    if (isTerminal(run.state)) return text(409, 'run already finished');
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
  if (input.method === 'POST' && (path === '/webhooks/jira' || path === '/webhooks/github')) {
    if (!limiterFor(deps).allow(input.remote))
      return { status: 429, body: 'rate limited', contentType: 'text/plain' };
    if (input.body.byteLength > (deps.maxBytes ?? 1_000_000)) {
      return { status: 413, body: 'body too large', contentType: 'text/plain' };
    }
    const fromJira = path.endsWith('jira');
    const secret = fromJira ? deps.jiraSecret : deps.githubSecret;
    const signature = fromJira
      ? (input.headers['x-hub-signature'] ?? input.headers['x-hub-signature-256'])
      : input.headers['x-hub-signature-256'];
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.body.toString('utf8')) as unknown;
    } catch {
      const denied = await acceptWebhook({
        raw: input.body,
        signature,
        secret,
        event: {
          source: path.endsWith('jira') ? 'jira' : 'github',
          externalEventId: 'malformed',
          issueKey: '',
          kind: 'ignore',
          actor: 'unknown',
          authorized: false,
          projectKnown: false,
        },
        store: deps.store,
        queue: deps.queue,
      });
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

async function jira(
  deps: ApiDeps,
  raw: Buffer,
  signature: string | undefined,
  parsed: unknown,
): Promise<ApiResult> {
  const body = jiraSchema.safeParse(parsed);
  if (!body.success) return { status: 400, body: 'malformed', contentType: 'text/plain' };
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
    botAccountId: deps.botAccountId,
    triggerLabel: project?.trigger.label ?? 'factory',
    readyStatus: project?.trigger.ready_status ?? '',
    approvedStatus: project?.statuses.spec_approved ?? '',
    changesStatus: project?.statuses.changes_requested ?? '',
    runState: active?.state ?? null,
  });
  const result = await acceptWebhook({
    raw,
    signature,
    secret: deps.jiraSecret,
    event: {
      source: 'jira',
      externalEventId: body.data.comment?.id ?? createHash('sha256').update(raw).digest('hex'),
      issueKey: key,
      kind,
      actor,
      authorized: Boolean(project && project.allowed_requesters.includes(actor)),
      projectKnown: Boolean(project),
    },
    store: deps.store,
    queue: deps.queue,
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
  if (!body.success) return { status: 400, body: 'malformed', contentType: 'text/plain' };
  const ref = body.data.pull_request?.head?.ref ?? '';
  const match = /^factory\/([A-Z][A-Z0-9]+-\d+)/.exec(ref);
  const result = await acceptWebhook({
    raw,
    signature,
    secret: deps.githubSecret,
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
  });
  return { status: result.status, body: result.ignored ?? 'accepted', contentType: 'text/plain' };
}
