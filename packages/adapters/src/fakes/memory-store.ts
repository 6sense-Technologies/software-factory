import {
  ActiveRunExistsError,
  ConcurrentModificationError,
  DuplicateIssueError,
  FactoryError,
  NotFoundError,
  RUNNING_STATES,
  canonicalEvent,
  isTerminal,
  sha256,
  type Artifact,
  type BudgetLimits,
  type ContextSnapshot,
  type FactoryStore,
  type Feedback,
  type Issue,
  type IssuePatch,
  type NewArtifact,
  type NewContextSnapshot,
  type NewFeedback,
  type NewIssue,
  type NewProjectKnowledge,
  type NewPromptUsage,
  type NewRun,
  type NewRunEvent,
  type NewWebhookEvent,
  type ProjectKnowledge,
  type PromptUsage,
  type Run,
  type RunEvent,
  type TransitionWrite,
  type WebhookEvent,
} from '@factory/core';
import { randomUUID } from 'node:crypto';

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class MemoryFactoryStore implements FactoryStore {
  readonly issues = new Map<string, Issue>();
  readonly runs = new Map<string, Run>();
  readonly events: RunEvent[] = [];
  readonly artifacts: Artifact[] = [];
  readonly webhooks: WebhookEvent[] = [];
  readonly feedback: Feedback[] = [];
  readonly snapshots: ContextSnapshot[] = [];
  readonly promptUsages: PromptUsage[] = [];
  readonly knowledge: ProjectKnowledge[] = [];
  private position = 0;

  async insertIssue(input: NewIssue): Promise<Issue> {
    if ([...this.issues.values()].some((issue) => issue.jiraKey === input.jiraKey)) {
      throw new DuplicateIssueError(input.jiraKey);
    }
    const now = new Date();
    const issue: Issue = {
      id: randomUUID(),
      jiraKey: input.jiraKey,
      jiraProject: input.jiraProject,
      repo: input.repo ?? null,
      baseBranch: input.baseBranch ?? null,
      workBranch: input.workBranch ?? null,
      prUrl: null,
      prNumber: null,
      currentSpecVersion: 0,
      status: input.status ?? 'active',
      createdAt: now,
      updatedAt: now,
    };
    this.issues.set(issue.id, issue);
    return clone(issue);
  }

  async findIssueById(id: string): Promise<Issue | null> {
    const issue = this.issues.get(id);
    return issue ? clone(issue) : null;
  }

  async findIssueByKey(jiraKey: string): Promise<Issue | null> {
    const issue = [...this.issues.values()].find((item) => item.jiraKey === jiraKey);
    return issue ? clone(issue) : null;
  }

  async listIssues(): Promise<Issue[]> {
    return [...this.issues.values()]
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
      .map(clone);
  }

  async updateIssue(id: string, patch: IssuePatch): Promise<Issue> {
    const issue = this.issues.get(id);
    if (!issue) throw new NotFoundError('issue', id);
    Object.assign(issue, patch, { updatedAt: new Date() });
    return clone(issue);
  }

  async insertRun(input: NewRun): Promise<Run> {
    const active = [...this.runs.values()].find(
      (run) => run.issueId === input.issueId && !isTerminal(run.state),
    );
    if (active) throw new ActiveRunExistsError(input.issueId);
    const now = new Date();
    const run: Run = {
      id: randomUUID(),
      issueId: input.issueId,
      parentRunId: input.parentRunId ?? null,
      type: input.type,
      state: input.state ?? 'RECEIVED',
      stateReason: input.stateReason ?? null,
      attemptCounts: {},
      budgetLimits: input.budgetLimits,
      tokensIn: 0,
      tokensOut: 0,
      costUsd: 0,
      startedAt: now,
      finishedAt: null,
      lockedBy: null,
      lockExpiresAt: null,
      cancelRequested: false,
      triggerEventId: input.triggerEventId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.runs.set(run.id, run);
    this.pushEvent({
      runId: run.id,
      kind: 'run_created',
      eventType: 'RUN_CREATED',
      stage: 'RECEIVED',
      fromState: null,
      toState: run.state,
      payload: { type: run.type, parentRunId: run.parentRunId },
      actor: 'system',
    });
    return clone(run);
  }

  async findRunById(id: string): Promise<Run | null> {
    const run = this.runs.get(id);
    return run ? clone(run) : null;
  }

  async listRuns(): Promise<Run[]> {
    return [...this.runs.values()]
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
      .map(clone);
  }

  async listRunsByIssue(issueId: string): Promise<Run[]> {
    return [...this.runs.values()].filter((run) => run.issueId === issueId).map(clone);
  }

  async findActiveRunByIssue(issueId: string): Promise<Run | null> {
    const run = [...this.runs.values()].find(
      (item) => item.issueId === issueId && !isTerminal(item.state),
    );
    return run ? clone(run) : null;
  }

  async countActiveRunsForProject(jiraProject: string): Promise<number> {
    return [...this.runs.values()].filter((run) => {
      const issue = this.issues.get(run.issueId);
      return issue?.jiraProject === jiraProject && !isTerminal(run.state);
    }).length;
  }

  async countRunsForProjectSince(jiraProject: string, since: Date): Promise<number> {
    return [...this.runs.values()].filter((run) => {
      const issue = this.issues.get(run.issueId);
      return issue?.jiraProject === jiraProject && run.createdAt >= since;
    }).length;
  }

  async listRunsInStates(states: readonly Run['state'][]): Promise<Run[]> {
    const allowed = new Set<string>(states);
    return [...this.runs.values()].filter((run) => allowed.has(run.state)).map(clone);
  }

  async listStuckRuns(now: Date): Promise<Run[]> {
    return [...this.runs.values()]
      .filter(
        (run) =>
          (RUNNING_STATES as readonly string[]).includes(run.state) &&
          (run.lockExpiresAt === null || run.lockExpiresAt < now),
      )
      .map(clone);
  }

  async setLock(runId: string, lockedBy: string, lockExpiresAt: Date): Promise<void> {
    const run = this.runs.get(runId);
    if (!run) throw new NotFoundError('run', runId);
    run.lockedBy = lockedBy;
    run.lockExpiresAt = lockExpiresAt;
    run.updatedAt = new Date();
  }

  async clearLock(runId: string, lockedBy: string): Promise<void> {
    const run = this.runs.get(runId);
    if (!run || run.lockedBy !== lockedBy) return;
    run.lockedBy = null;
    run.lockExpiresAt = null;
    run.updatedAt = new Date();
  }

  async requestCancel(runId: string): Promise<void> {
    const run = this.runs.get(runId);
    if (!run) throw new NotFoundError('run', runId);
    run.cancelRequested = true;
    run.updatedAt = new Date();
  }

  async addUsage(
    runId: string,
    tokensIn: number,
    tokensOut: number,
    costUsd: number,
  ): Promise<Run> {
    const run = this.runs.get(runId);
    if (!run) throw new NotFoundError('run', runId);
    run.tokensIn += tokensIn;
    run.tokensOut += tokensOut;
    run.costUsd += costUsd;
    run.updatedAt = new Date();
    return clone(run);
  }

  async commitTransition(input: TransitionWrite): Promise<Run> {
    const run = this.runs.get(input.runId);
    if (!run || run.state !== input.fromState) throw new ConcurrentModificationError(input.runId);
    const now = new Date();
    run.state = input.toState;
    if (input.stateReason !== undefined) run.stateReason = input.stateReason;
    if (input.patch?.attemptCounts) run.attemptCounts = input.patch.attemptCounts;
    if (input.patch?.tokensIn !== undefined) run.tokensIn = input.patch.tokensIn;
    if (input.patch?.tokensOut !== undefined) run.tokensOut = input.patch.tokensOut;
    if (input.patch?.costUsd !== undefined) run.costUsd = input.patch.costUsd;
    if (input.patch?.cancelRequested !== undefined)
      run.cancelRequested = input.patch.cancelRequested;
    if (input.patch?.startedAt) run.startedAt = input.patch.startedAt;
    if (isTerminal(input.toState)) run.finishedAt = now;
    else if (input.patch?.finishedAt) run.finishedAt = input.patch.finishedAt;
    run.updatedAt = now;
    const named = canonicalEvent(input.kind, input.payload);
    this.pushEvent({
      runId: run.id,
      kind: input.kind,
      eventType: input.eventType ?? named.eventType,
      stage: input.stage ?? named.stage,
      fromState: input.fromState,
      toState: input.toState,
      payload: input.payload ?? {},
      actor: input.actor,
    });
    return clone(run);
  }

  async listEvents(runId: string): Promise<RunEvent[]> {
    return this.events
      .filter((event) => event.runId === runId)
      .sort((left, right) => left.position - right.position)
      .map(clone);
  }

  async insertArtifact(input: NewArtifact): Promise<Artifact> {
    const now = new Date();
    const artifact: Artifact = { id: randomUUID(), ...input, createdAt: now, updatedAt: now };
    this.artifacts.push(artifact);
    return clone(artifact);
  }

  async listArtifacts(issueId: string, kind?: Artifact['kind']): Promise<Artifact[]> {
    return this.artifacts
      .filter(
        (artifact) =>
          artifact.issueId === issueId && (kind === undefined || artifact.kind === kind),
      )
      .map(clone);
  }

  async listArtifactsByRun(runId: string, kind?: Artifact['kind']): Promise<Artifact[]> {
    return this.artifacts
      .filter(
        (artifact) => artifact.runId === runId && (kind === undefined || artifact.kind === kind),
      )
      .map(clone);
  }

  async recordWebhookEvent(
    input: NewWebhookEvent,
  ): Promise<{ inserted: boolean; event: WebhookEvent }> {
    const existing = this.webhooks.find(
      (event) => event.source === input.source && event.externalEventId === input.externalEventId,
    );
    if (existing) return { inserted: false, event: clone(existing) };
    const now = new Date();
    const event: WebhookEvent = {
      id: randomUUID(),
      ...input,
      receivedAt: now,
      processed: false,
      createdAt: now,
      updatedAt: now,
    };
    this.webhooks.push(event);
    return { inserted: true, event: clone(event) };
  }

  async markWebhookProcessed(id: string): Promise<void> {
    const event = this.webhooks.find((item) => item.id === id);
    if (!event) throw new NotFoundError('webhook_event', id);
    event.processed = true;
    event.updatedAt = new Date();
  }

  async insertFeedback(input: NewFeedback): Promise<Feedback> {
    const now = new Date();
    const row: Feedback = {
      id: randomUUID(),
      runId: input.runId,
      gate: input.gate,
      decision: input.decision,
      comment: input.comment,
      actor: input.actor,
      specVersion: input.specVersion ?? null,
      specSha256: input.specSha256 ?? null,
      externalEventId: input.externalEventId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.feedback.push(row);
    return clone(row);
  }

  async listFeedback(runId: string): Promise<Feedback[]> {
    return this.feedback.filter((item) => item.runId === runId).map(clone);
  }

  async appendEvent(input: NewRunEvent): Promise<RunEvent> {
    if (input.attempt !== undefined) {
      const existing = this.events.find((event) => {
        if (event.runId !== input.runId || event.eventType !== input.eventType) return false;
        const payload = event.payload;
        return (
          typeof payload === 'object' &&
          payload !== null &&
          'attempt' in payload &&
          (payload as { attempt?: number }).attempt === input.attempt
        );
      });
      if (existing) return clone(existing);
    }
    return this.pushEvent({
      runId: input.runId,
      kind: input.kind,
      eventType: input.eventType,
      stage: input.stage,
      fromState: input.fromState ?? null,
      toState: input.toState ?? null,
      payload: input.payload ?? {},
      actor: input.actor,
    });
  }

  async insertContextSnapshot(input: NewContextSnapshot): Promise<ContextSnapshot> {
    const existing = this.snapshots.find(
      (snapshot) =>
        snapshot.runId === input.runId &&
        snapshot.stage === input.stage &&
        snapshot.attempt === input.attempt,
    );
    if (existing) return clone(existing);
    const snapshot: ContextSnapshot = { id: randomUUID(), ...input, createdAt: new Date() };
    this.snapshots.push(snapshot);
    return clone(snapshot);
  }

  async listContextSnapshots(runId: string): Promise<ContextSnapshot[]> {
    return this.snapshots.filter((snapshot) => snapshot.runId === runId).map(clone);
  }

  async insertPromptUsage(input: NewPromptUsage): Promise<PromptUsage> {
    const usage: PromptUsage = { id: randomUUID(), ...input, createdAt: new Date() };
    this.promptUsages.push(usage);
    return clone(usage);
  }

  async listPromptUsages(runId: string): Promise<PromptUsage[]> {
    return this.promptUsages
      .filter((usage) => usage.runId === runId)
      .sort((left, right) => left.callIndex - right.callIndex)
      .map(clone);
  }

  async insertProjectKnowledge(input: NewProjectKnowledge): Promise<ProjectKnowledge> {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(input.slug)) {
      throw new FactoryError('project knowledge slug is invalid');
    }
    if (input.content.length === 0 || input.content.length > 20_000) {
      throw new FactoryError('project knowledge content is out of bounds');
    }
    if (input.title.trim().length === 0 || input.source.trim().length === 0) {
      throw new FactoryError('project knowledge source is required');
    }
    const contentSha256 = sha256(input.content);
    const sameSlug = this.knowledge.filter(
      (item) => item.projectKey === input.projectKey && item.slug === input.slug,
    );
    const latest = [...sameSlug].sort((left, right) => right.version - left.version)[0];
    if (latest && latest.contentSha256 === contentSha256) return clone(latest);
    const row: ProjectKnowledge = {
      id: randomUUID(),
      projectKey: input.projectKey,
      slug: input.slug,
      version: (latest?.version ?? 0) + 1,
      title: input.title,
      source: input.source,
      content: input.content,
      contentSha256,
      createdAt: new Date(),
    };
    this.knowledge.push(row);
    return clone(row);
  }

  async listProjectKnowledge(projectKey: string): Promise<ProjectKnowledge[]> {
    const latest = new Map<string, ProjectKnowledge>();
    for (const item of this.knowledge) {
      if (item.projectKey !== projectKey) continue;
      const current = latest.get(item.slug);
      if (!current || item.version > current.version) latest.set(item.slug, item);
    }
    return [...latest.values()].map(clone);
  }

  private pushEvent(input: Omit<RunEvent, 'id' | 'position' | 'createdAt'>): RunEvent {
    this.position += 1;
    const event: RunEvent = {
      id: randomUUID(),
      position: this.position,
      createdAt: new Date(),
      ...input,
    };
    this.events.push(event);
    return clone(event);
  }
}

export const sampleBudget: BudgetLimits = {
  maxCostUsd: 5,
  maxTokens: 500_000,
  maxStageWallMs: 600_000,
  maxAttempts: 3,
};
