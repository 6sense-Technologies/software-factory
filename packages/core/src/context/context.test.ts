import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MemoryArtifactStore } from '../../../adapters/src/fakes/memory-artifacts.js';
import { FakeScm } from '../../../adapters/src/fakes/fake-scm.js';
import { MemoryQueue } from '../../../adapters/src/fakes/support.js';
import { MemoryFactoryStore, sampleBudget } from '../../../adapters/src/fakes/memory-store.js';
import { acceptWebhook } from '../intake/accept.js';
import { signBody } from '../intake/signature.js';
import { driveRun } from '../orchestrator/drive.js';
import { transition } from '../orchestrator/transition.js';
import type {
  JiraIssue,
  LlmChatRequest,
  LlmChatResponse,
  LlmClient,
  Logger,
  ProjectConfig,
} from '../index.js';
import { approvalAuthorizes, authorizedSpec } from './approval.js';
import { assembleContext, getProjectKnowledge, validateContext } from './assemble.js';
import { openStage } from './open.js';
import { buildBuildPrompt, buildPullRequestBody, buildTestPrompt } from './prompts.js';
import type { StageContext } from './types.js';

const project: ProjectConfig = {
  repos: [
    {
      repo: 'org/backend',
      base_branch: 'main',
      test_command: 'pnpm test',
      lint_command: 'pnpm test',
      typecheck_command: 'pnpm test',
      allowed_paths: ['src/', 'test/'],
      forbidden_paths: ['.github/'],
      sandbox_image: 'factory-sandbox:node22',
    },
  ],
  trigger: { label: 'factory', ready_status: 'Ready for Factory' },
  allowed_requesters: ['human'],
  limits: {
    max_concurrent_runs: 2,
    max_cost_usd_per_run: 5,
    max_runs_per_day: 20,
    max_stage_attempts: 3,
    gate_reminder_days: 2,
    gate_stale_days: 5,
  },
  statuses: {
    spec_review: 'Spec Review',
    spec_approved: 'Spec Approved',
    in_review: 'In Review',
    needs_human: 'Needs Human',
    changes_requested: 'Changes Requested',
  },
  high_risk_areas: ['auth', 'payments'],
};

const specText = `# Overview
Add a health check.

# Requirements
### REQ-001 Health
Given the service is up, When a client calls /health, Then it returns 200.

# Constraints
None.

# Out of Scope
UI.

# Affected Components
src/health.ts

# Risks
Low.

# Open Questions
None.
`;

function sha(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

describe('approval integrity', () => {
  it('rejects a rejected specification and a different specification hash', () => {
    const hash = sha(specText);
    expect(
      approvalAuthorizes(
        { decision: 'rejected', specVersion: 1, specSha256: hash },
        { version: 1, sha256: hash },
      ),
    ).toBe(false);
    expect(
      approvalAuthorizes(
        { decision: 'approved', specVersion: 1, specSha256: hash },
        { version: 2, sha256: sha('other spec') },
      ),
    ).toBe(false);
    expect(
      approvalAuthorizes(
        { decision: 'approved', specVersion: 1, specSha256: hash },
        { version: 1, sha256: hash },
      ),
    ).toBe(true);
  });

  it('does not let an older approval cover a newer specification', () => {
    const first = sha('spec-v1');
    const second = sha('spec-v2');
    const specs = [artifact('spec', 1, first), artifact('spec', 2, second)];
    const events = [
      event('spec_ready', 1, { artifacts: [{ kind: 'spec', version: 1, sha256: first }] }),
      event('spec_approved', 2, {}),
      event('spec_ready', 3, { artifacts: [{ kind: 'spec', version: 2, sha256: second }] }),
    ];
    expect(authorizedSpec(specs, events)).toBeNull();
  });

  it('does not authorize a build from a rejected specification', () => {
    const hash = sha(specText);
    const specs = [artifact('spec', 1, hash)];
    const events = [
      event('spec_ready', 1, { artifacts: [{ kind: 'spec', version: 1, sha256: hash }] }),
      event('spec_rejected', 2, { reason: 'add the timeout' }),
    ];
    expect(authorizedSpec(specs, events)).toBeNull();
  });
});

describe('stage context', () => {
  it('reconstructs build and test context from persisted artifacts', async () => {
    const seeded = await seedBuild();
    const ctx = await assembleContext(seeded.run.id, {
      store: seeded.store,
      artifacts: seeded.files,
      project,
      issueKey: 'PROJ-1',
      commit: 'abc123',
      model: 'strong',
    });
    const build = buildBuildPrompt(ctx);
    expect(build.user).toContain(specText.trim().slice(0, 40));
    expect(build.user).toContain(seeded.specHash);
    expect(build.user).not.toContain('PARENT_ONLY_SECRET');
    const testPrompt = buildTestPrompt({
      ...ctx,
      diff: { ref: ctx.spec!.ref, text: 'diff --git a/src/health.ts' },
      previousAttemptSummary: 'TEST_FAILED: REQ-001 timed out',
    });
    expect(testPrompt.user).toContain('REQ-001');
    expect(testPrompt.user).toContain('Given the service is up');
    expect(testPrompt.user).toContain('REQ-001 timed out');
    const body = buildPullRequestBody({
      ...ctx,
      testReport: { ref: ctx.spec!.ref, text: '{"summary":"passed"}' },
      ciReport: { ref: ctx.spec!.ref, text: 'pnpm test exit 0' },
      repository: { ...ctx.repository, commit: 'abc123' },
    });
    expect(body).toContain('REQ-001');
    expect(body).toContain(seeded.specHash);
    expect(body).toContain('passed');
    expect(body).toContain('pnpm test exit 0');
    expect(body).toContain('abc123');
  });

  it('includes the previous test failure when a build is retried', async () => {
    const seeded = await seedBuild();
    await seeded.files.put({
      issueKey: 'PROJ-1',
      runId: seeded.run.id,
      kind: 'test_report',
      version: 1,
      ext: 'json',
      content: Buffer.from('{"summary":"REQ-001 timed out"}'),
    });
    const report = sha('{"summary":"REQ-001 timed out"}');
    await seeded.store.insertArtifact({
      runId: seeded.run.id,
      issueId: seeded.issue.id,
      kind: 'test_report',
      version: 1,
      storagePath: `artifacts/PROJ-1/${seeded.run.id}/test_report-v1.json`,
      sha256: report,
      sizeBytes: 32,
    });
    await seeded.store.appendEvent({
      runId: seeded.run.id,
      kind: 'tests_failed',
      eventType: 'TEST_FAILED',
      stage: 'TEST_RUNNING',
      actor: 'system',
      payload: { reason: 'REQ-001 timed out' },
    });
    const ctx = await assembleContext(seeded.run.id, {
      store: seeded.store,
      artifacts: seeded.files,
      project,
      issueKey: 'PROJ-1',
      commit: 'abc123',
      model: 'strong',
    });
    expect(ctx.previousAttemptSummary).toContain('REQ-001 timed out');
    expect(buildBuildPrompt(ctx).user).toContain('REQ-001 timed out');
  });

  it('keeps another ticket and another project out of the run', async () => {
    const seeded = await seedBuild();
    const otherIssue = await seeded.store.insertIssue({
      jiraKey: 'OTHER-9',
      jiraProject: 'OTHER',
      repo: 'org/other',
    });
    const otherRun = await seeded.store.insertRun({
      issueId: otherIssue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      state: 'DONE',
    });
    await seeded.files.put({
      issueKey: 'OTHER-9',
      runId: otherRun.id,
      kind: 'spec',
      version: 1,
      ext: 'md',
      content: Buffer.from('PARENT_ONLY_SECRET'),
    });
    await seeded.store.insertArtifact({
      runId: otherRun.id,
      issueId: otherIssue.id,
      kind: 'spec',
      version: 1,
      storagePath: `artifacts/OTHER-9/${otherRun.id}/spec-v1.md`,
      sha256: sha('PARENT_ONLY_SECRET'),
      sizeBytes: 18,
    });
    await seeded.store.insertProjectKnowledge({
      projectKey: 'PROJ',
      slug: 'api',
      title: 'API',
      source: 'docs/api.md',
      content: 'use zod at the boundary',
    });
    await seeded.store.insertProjectKnowledge({
      projectKey: 'OTHER',
      slug: 'api',
      title: 'Hidden',
      source: 'docs/hidden.md',
      content: 'OTHER_PROJECT_SECRET',
    });
    const knowledge = await getProjectKnowledge(seeded.store, 'PROJ');
    expect(knowledge.map((item) => item.content)).toEqual(['use zod at the boundary']);
    const ctx = await assembleContext(seeded.run.id, {
      store: seeded.store,
      artifacts: seeded.files,
      project,
      issueKey: 'PROJ-1',
      commit: 'abc123',
      model: 'strong',
    });
    const packed = JSON.stringify(ctx);
    expect(packed).not.toContain('PARENT_ONLY_SECRET');
    expect(packed).not.toContain('OTHER_PROJECT_SECRET');
    expect(packed).toContain('use zod at the boundary');
    const leaked = {
      ...ctx,
      knowledge: [...ctx.knowledge, { ...knowledge[0]!, projectKey: 'OTHER' }],
    };
    expect(validateContext(leaked as StageContext).join(' ')).toContain('project boundary');
  });

  it('reuses the same snapshot and start event when a worker restarts', async () => {
    const seeded = await seedBuild();
    const scm = new FakeScm();
    scm.headSha = 'abc123';
    const first = await openStage(seeded.run, {
      store: seeded.store,
      artifacts: seeded.files,
      project,
      issueKey: 'PROJ-1',
      scm,
      modelStrong: 'strong',
      modelCheap: 'cheap',
    });
    const second = await openStage(seeded.run, {
      store: seeded.store,
      artifacts: seeded.files,
      project,
      issueKey: 'PROJ-1',
      scm,
      modelStrong: 'strong',
      modelCheap: 'cheap',
    });
    const snapshots = await seeded.store.listContextSnapshots(seeded.run.id);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({
      stage: 'BUILD_RUNNING',
      specVersion: 1,
      specSha256: seeded.specHash,
      repositoryCommit: 'abc123',
      promptVersion: first.context.promptVersion,
    });
    expect(second.context.spec?.ref.sha256).toBe(seeded.specHash);
    const starts = (await seeded.store.listEvents(seeded.run.id)).filter(
      (item) => item.eventType === 'BUILD_STARTED',
    );
    expect(starts).toHaveLength(1);
    expect(first.block).toBeNull();
  });

  it('blocks a build when the stored approval does not match the latest spec', async () => {
    const seeded = await seedBuild();
    const replacement = 'spec without approval';
    await seeded.files.put({
      issueKey: 'PROJ-1',
      runId: seeded.run.id,
      kind: 'spec',
      version: 2,
      ext: 'md',
      content: Buffer.from(replacement),
    });
    await seeded.store.insertArtifact({
      runId: seeded.run.id,
      issueId: seeded.issue.id,
      kind: 'spec',
      version: 2,
      storagePath: `artifacts/PROJ-1/${seeded.run.id}/spec-v2.md`,
      sha256: sha(replacement),
      sizeBytes: replacement.length,
    });
    const opened = await openStage(seeded.run, {
      store: seeded.store,
      artifacts: seeded.files,
      project,
      issueKey: 'PROJ-1',
      scm: new FakeScm(),
      modelStrong: 'strong',
      modelCheap: 'cheap',
    });
    expect(opened.block?.type).toBe('approval_invalidated');
  });

  it('keeps required spec and jira items and drops optional context over budget', async () => {
    const seeded = await seedBuild();
    await seeded.store.insertProjectKnowledge({
      projectKey: 'PROJ',
      slug: 'noise',
      title: 'Noise',
      source: 'docs/noise.md',
      content: 'unrelated payroll export notes '.repeat(80),
    });
    const ctx = await assembleContext(seeded.run.id, {
      store: seeded.store,
      artifacts: seeded.files,
      project,
      issueKey: 'PROJ-1',
      commit: 'abc123',
      model: 'strong',
      budget: 80,
    });
    expect(ctx.spec?.ref.sha256).toBe(seeded.specHash);
    expect(ctx.inputSnapshot?.text).toContain('Given the service is up');
    expect(ctx.items.some((item) => item.kind === 'spec' && item.required)).toBe(true);
    expect(ctx.omitted.some((item) => item.kind === 'knowledge')).toBe(true);
    expect(ctx.tokenEstimate).toBeGreaterThan(0);
    expect(ctx.contextSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('makes a build discovery available to the next stage and ignores transcripts', async () => {
    const seeded = await seedBuild();
    const discovery = JSON.stringify({
      stage: 'BUILD_RUNNING',
      attempt: 1,
      findings: ['existing auth middleware in src/auth.ts'],
      decisions: ['reuse SessionService'],
      references: [{ kind: 'spec', version: 1, sha256: seeded.specHash }],
    });
    await seeded.files.put({
      issueKey: 'PROJ-1',
      runId: seeded.run.id,
      kind: 'discovery',
      version: 1,
      ext: 'json',
      content: Buffer.from(discovery),
    });
    await seeded.store.insertArtifact({
      runId: seeded.run.id,
      issueId: seeded.issue.id,
      kind: 'discovery',
      version: 1,
      storagePath: `artifacts/PROJ-1/${seeded.run.id}/discovery-v1.json`,
      sha256: sha(discovery),
      sizeBytes: discovery.length,
    });
    const transcript = 'TRANSCRIPT_SHOULD_NOT_APPEAR';
    await seeded.files.put({
      issueKey: 'PROJ-1',
      runId: seeded.run.id,
      kind: 'transcript',
      version: 1,
      ext: 'json',
      content: Buffer.from(transcript),
    });
    await seeded.store.insertArtifact({
      runId: seeded.run.id,
      issueId: seeded.issue.id,
      kind: 'transcript',
      version: 1,
      storagePath: `artifacts/PROJ-1/${seeded.run.id}/transcript-v1.json`,
      sha256: sha(transcript),
      sizeBytes: transcript.length,
    });
    await seeded.store.insertArtifact({
      runId: seeded.run.id,
      issueId: seeded.issue.id,
      kind: 'diff',
      version: 1,
      storagePath: `artifacts/PROJ-1/${seeded.run.id}/diff-v1.diff`,
      sha256: sha('diff --git a/src/health.ts'),
      sizeBytes: 24,
    });
    await seeded.files.put({
      issueKey: 'PROJ-1',
      runId: seeded.run.id,
      kind: 'diff',
      version: 1,
      ext: 'diff',
      content: Buffer.from('diff --git a/src/health.ts'),
    });
    const ctx = await assembleContext(seeded.run.id, {
      store: seeded.store,
      artifacts: seeded.files,
      project,
      issueKey: 'PROJ-1',
      commit: 'abc123',
      model: 'strong',
    });
    const build = buildBuildPrompt(ctx);
    expect(build.user).toContain('existing auth middleware in src/auth.ts');
    expect(build.user).toContain('reuse SessionService');
    expect(build.user).not.toContain('TRANSCRIPT_SHOULD_NOT_APPEAR');
    expect(build.user).toContain(ctx.contextSha256);
  });
});

describe('webhook idempotency', () => {
  it('does not enqueue a second run for a duplicate delivery', async () => {
    const raw = Buffer.from('{"webhookEvent":"jira:issue_updated"}');
    const store = new MemoryFactoryStore();
    const queue = new MemoryQueue();
    const input = {
      raw,
      signature: signBody('test-secret', raw),
      secret: 'test-secret',
      event: {
        source: 'jira',
        externalEventId: 'evt-1',
        issueKey: 'PROJ-1',
        kind: 'trigger' as const,
        actor: 'human',
        authorized: true,
        projectKnown: true,
      },
      store,
      queue,
    };
    expect((await acceptWebhook(input)).status).toBe(200);
    expect((await acceptWebhook(input)).ignored).toBe('duplicate');
    expect(queue.jobs).toHaveLength(1);
  });
});

describe('pipeline context', () => {
  it('sends the approved specification to build and the test evidence to the pull request', async () => {
    const recorder = new RecordingLlm([
      text(JSON.stringify({ sufficient: true, missing: [], questions: [], risk: 'low' })),
      text(specText),
      call('write_file', { path: 'src/health.ts', content: 'export const ok = true\n' }),
      call('finish', { result: 'implemented REQ-001' }),
      text(
        JSON.stringify({
          results: [
            {
              requirementId: 'REQ-001',
              criterion: 'returns 200',
              tests: ['test/health.test.ts'],
              result: 'pass',
            },
          ],
          summary: 'passed',
        }),
      ),
    ]);
    const { store, run, ports } = await harness(recorder);
    let current = await driveRun(run.id, {
      ...ports,
      store,
      jira: ports.jira,
      statuses: project.statuses,
    });
    expect(current.state).toBe('AWAITING_SPEC_APPROVAL');
    await transition(current, { type: 'spec_approved', actor: 'jira:human' }, store);
    current = await driveRun(current.id, {
      ...ports,
      store,
      jira: ports.jira,
      statuses: project.statuses,
    });
    expect(current.state).toBe('AWAITING_MERGE');
    const buildRequest = recorder.requests.find((request) =>
      request.messages.some((message) =>
        message.content.includes('Implement approved specification'),
      ),
    );
    expect(buildRequest?.messages.map((message) => message.content).join('\n')).toContain(
      'REQ-001',
    );
    const testRequest = recorder.requests.find((request) =>
      request.messages.some((message) =>
        message.content.includes('Verify the approved acceptance criteria'),
      ),
    );
    expect(testRequest?.messages.map((message) => message.content).join('\n')).toContain(
      'Given the service is up',
    );
    expect((ports.scm as FakeScm).body).toContain('REQ-001');
    expect((ports.scm as FakeScm).body).toContain('passed');
    const snapshots = await store.listContextSnapshots(run.id);
    const buildSnapshot = snapshots.find((item) => item.stage === 'BUILD_RUNNING');
    expect(buildSnapshot?.specVersion).toBe(1);
    expect(buildSnapshot?.specSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(buildSnapshot?.modelConfig.contextSha256).toMatch(/^[a-f0-9]{64}$/);
    expect((await store.listArtifacts(run.issueId, 'discovery')).length).toBeGreaterThan(0);
  });
});

function artifact(kind: 'spec', version: number, hash: string) {
  return {
    id: `artifact-${version}`,
    runId: 'run',
    issueId: 'issue',
    kind,
    version,
    storagePath: `spec-v${version}.md`,
    sha256: hash,
    sizeBytes: 10,
    createdAt: new Date(version),
    updatedAt: new Date(version),
  };
}

function event(kind: string, position: number, payload: unknown) {
  return {
    id: `event-${position}`,
    runId: 'run',
    kind,
    eventType: kind.toUpperCase(),
    stage: kind,
    position,
    fromState: null,
    toState: null,
    payload,
    actor: 'system',
    createdAt: new Date(position),
  };
}

async function seedBuild() {
  const store = new MemoryFactoryStore();
  const files = new MemoryArtifactStore();
  const issue = await store.insertIssue({
    jiraKey: 'PROJ-1',
    jiraProject: 'PROJ',
    repo: 'org/backend',
    baseBranch: 'main',
    workBranch: 'factory/PROJ-1',
  });
  const run = await store.insertRun({
    issueId: issue.id,
    type: 'initial',
    budgetLimits: sampleBudget,
    state: 'BUILD_RUNNING',
  });
  const specHash = sha(specText);
  const specPath = `artifacts/PROJ-1/${run.id}/spec-v1.md`;
  await files.put({
    issueKey: 'PROJ-1',
    runId: run.id,
    kind: 'spec',
    version: 1,
    ext: 'md',
    content: Buffer.from(specText),
  });
  await store.insertArtifact({
    runId: run.id,
    issueId: issue.id,
    kind: 'spec',
    version: 1,
    storagePath: specPath,
    sha256: specHash,
    sizeBytes: specText.length,
  });
  const snapshot = JSON.stringify({
    summary: 'Health check',
    description: 'Given the service is up, When a client calls /health, Then it returns 200.',
  });
  await files.put({
    issueKey: 'PROJ-1',
    runId: run.id,
    kind: 'srs',
    version: 1,
    ext: 'md',
    content: Buffer.from(
      'Given the service is up, When a client calls /health, Then it returns 200.',
    ),
  });
  await store.insertArtifact({
    runId: run.id,
    issueId: issue.id,
    kind: 'srs',
    version: 1,
    storagePath: `artifacts/PROJ-1/${run.id}/srs-v1.md`,
    sha256: sha('Given the service is up, When a client calls /health, Then it returns 200.'),
    sizeBytes: 40,
  });
  await files.put({
    issueKey: 'PROJ-1',
    runId: run.id,
    kind: 'input_report',
    version: 1,
    ext: 'json',
    content: Buffer.from(snapshot),
  });
  await store.insertArtifact({
    runId: run.id,
    issueId: issue.id,
    kind: 'input_report',
    version: 1,
    storagePath: `artifacts/PROJ-1/${run.id}/input_report-v1.json`,
    sha256: sha(snapshot),
    sizeBytes: snapshot.length,
  });
  await store.appendEvent({
    runId: run.id,
    kind: 'spec_ready',
    eventType: 'SPEC_GENERATED',
    stage: 'SPEC_RUNNING',
    actor: 'system',
    payload: { artifacts: [{ kind: 'spec', version: 1, sha256: specHash }] },
  });
  await store.appendEvent({
    runId: run.id,
    kind: 'spec_approved',
    eventType: 'SPEC_APPROVED',
    stage: 'AWAITING_SPEC_APPROVAL',
    actor: 'jira:human',
    payload: { reason: 'approved' },
  });
  return { store, files, issue, run, specHash };
}

const logger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return logger;
  },
};

function text(value: string): LlmChatResponse {
  return {
    text: value,
    toolCalls: [],
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason: 'end',
  };
}

function call(name: string, args: unknown): LlmChatResponse {
  return {
    text: '',
    toolCalls: [{ id: name, name, arguments: args }],
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason: 'tool_use',
  };
}

class RecordingLlm implements LlmClient {
  readonly requests: LlmChatRequest[] = [];
  constructor(private readonly items: LlmChatResponse[]) {}
  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    this.requests.push(request);
    if (request.system.includes('Extract discoveries')) {
      return text(JSON.stringify({ findings: [], decisions: [], references: [] }));
    }
    const next = this.items.shift();
    if (!next) throw new Error('script exhausted');
    return next;
  }
}

async function harness(llm: LlmClient) {
  const { FakeJira } = await import('../../../adapters/src/fakes/fake-jira.js');
  const { FakeSandbox } = await import('../../../adapters/src/fakes/fake-sandbox.js');
  const store = new MemoryFactoryStore();
  const jira = new FakeJira();
  const issue: JiraIssue = {
    key: 'PROJ-7',
    projectKey: 'PROJ',
    summary: 'Health check',
    description: 'Given the service is up, When a client calls /health, Then it returns 200.',
    status: 'Ready for Factory',
    labels: ['factory'],
    comments: [],
    attachments: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  jira.seed(issue);
  const record = await store.insertIssue({
    jiraKey: issue.key,
    jiraProject: 'PROJ',
    repo: 'org/backend',
    baseBranch: 'main',
  });
  const run = await store.insertRun({
    issueId: record.id,
    type: 'initial',
    budgetLimits: sampleBudget,
  });
  const scm = new FakeScm();
  const sandbox = new FakeSandbox();
  const writeFile = sandbox.writeFile.bind(sandbox);
  sandbox.writeFile = async (file, content) => {
    await writeFile(file, content);
    const relative = file.replace(/^\/workspace\//, '');
    scm.diff = {
      files: [
        {
          path: relative,
          additions: 1,
          deletions: 0,
          binary: false,
          sizeBytes: content.byteLength,
        },
      ],
      patch: `diff --git a/${relative} b/${relative}\n`,
    };
  };
  return {
    store,
    run,
    ports: {
      llm,
      sandbox,
      scm,
      artifacts: new MemoryArtifactStore(),
      logger,
      modelStrong: 'strong',
      modelCheap: 'cheap',
      prices: {
        strong: { inputPerMillion: 1, outputPerMillion: 1 },
        cheap: { inputPerMillion: 1, outputPerMillion: 1 },
      },
      project,
      issue,
      jira,
    },
  };
}
