import {
  ActiveRunExistsError,
  ConcurrentModificationError,
  DuplicateIssueError,
  FactoryError,
  NotFoundError,
  RUNNING_STATES,
  TERMINAL_STATES,
  attemptCountsSchema,
  budgetLimitsSchema,
  canonicalEvent,
  isTerminal,
  sha256,
  issueStatusSchema,
  runStateSchema,
  runTypeSchema,
  type Artifact,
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
import { and, asc, desc, eq, gte, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import type { FactoryDb } from './client.js';
import {
  artifacts,
  contextSnapshots,
  feedback,
  issues,
  projectKnowledge,
  projectKnowledgeVersions,
  promptUsages,
  runEvents,
  runs,
  webhookEvents,
} from './schema.js';

type IssueRow = typeof issues.$inferSelect;
type RunRow = typeof runs.$inferSelect;
type EventRow = typeof runEvents.$inferSelect;
type ArtifactRow = typeof artifacts.$inferSelect;
type WebhookRow = typeof webhookEvents.$inferSelect;
type FeedbackRow = typeof feedback.$inferSelect;

function pgCodes(error: unknown): Array<{ code?: string; constraint?: string }> {
  const found: Array<{ code?: string; constraint?: string }> = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    const record = current as { code?: unknown; constraint_name?: unknown; cause?: unknown };
    found.push({
      code: typeof record.code === 'string' ? record.code : undefined,
      constraint: typeof record.constraint_name === 'string' ? record.constraint_name : undefined,
    });
    current = record.cause;
  }
  return found;
}

function isConstraint(error: unknown, name: string): boolean {
  return pgCodes(error).some((item) => item.code === '23505' && item.constraint === name);
}

function mapIssue(row: IssueRow): Issue {
  return {
    id: row.id,
    jiraKey: row.jiraKey,
    jiraProject: row.jiraProject,
    repo: row.repo,
    baseBranch: row.baseBranch,
    workBranch: row.workBranch,
    prUrl: row.prUrl,
    prNumber: row.prNumber,
    currentSpecVersion: row.currentSpecVersion,
    status: issueStatusSchema.parse(row.status),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRun(row: RunRow): Run {
  return {
    id: row.id,
    issueId: row.issueId,
    parentRunId: row.parentRunId,
    type: runTypeSchema.parse(row.type),
    state: runStateSchema.parse(row.state),
    stateReason: row.stateReason,
    attemptCounts: attemptCountsSchema.parse(row.attemptCounts),
    budgetLimits: budgetLimitsSchema.parse(row.budgetLimits),
    tokensIn: Number(row.tokensIn),
    tokensOut: Number(row.tokensOut),
    costUsd: Number(row.costUsd),
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    lockedBy: row.lockedBy,
    lockExpiresAt: row.lockExpiresAt,
    cancelRequested: row.cancelRequested,
    triggerEventId: row.triggerEventId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEvent(row: EventRow): RunEvent {
  return {
    id: row.id,
    runId: row.runId,
    kind: row.kind,
    eventType: row.eventType,
    stage: row.stage,
    position: Number(row.position),
    fromState: row.fromState === null ? null : runStateSchema.parse(row.fromState),
    toState: row.toState === null ? null : runStateSchema.parse(row.toState),
    payload: row.payload,
    actor: row.actor,
    createdAt: row.createdAt,
  };
}

function mapArtifact(row: ArtifactRow): Artifact {
  return {
    id: row.id,
    runId: row.runId,
    issueId: row.issueId,
    kind: row.kind as Artifact['kind'],
    version: row.version,
    storagePath: row.storagePath,
    sha256: row.sha256,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapWebhook(row: WebhookRow): WebhookEvent {
  return {
    id: row.id,
    source: row.source,
    externalEventId: row.externalEventId,
    payloadHash: row.payloadHash,
    receivedAt: row.receivedAt,
    processed: row.processed,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapFeedback(row: FeedbackRow): Feedback {
  return {
    id: row.id,
    runId: row.runId,
    gate: row.gate as Feedback['gate'],
    decision: row.decision as Feedback['decision'],
    comment: row.comment,
    actor: row.actor,
    specVersion: row.specVersion,
    specSha256: row.specSha256,
    externalEventId: row.externalEventId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class DrizzleFactoryStore implements FactoryStore {
  constructor(private readonly db: FactoryDb) {}

  async insertIssue(input: NewIssue): Promise<Issue> {
    try {
      const rows = await this.db
        .insert(issues)
        .values({
          jiraKey: input.jiraKey,
          jiraProject: input.jiraProject,
          repo: input.repo ?? null,
          baseBranch: input.baseBranch ?? null,
          workBranch: input.workBranch ?? null,
          status: input.status ?? 'active',
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('insert issue returned no row');
      return mapIssue(row);
    } catch (error) {
      if (isConstraint(error, 'issues_jira_key_unique')) {
        throw new DuplicateIssueError(input.jiraKey);
      }
      throw error;
    }
  }

  async findIssueById(id: string): Promise<Issue | null> {
    const rows = await this.db.select().from(issues).where(eq(issues.id, id)).limit(1);
    return rows[0] ? mapIssue(rows[0]) : null;
  }

  async findIssueByKey(jiraKey: string): Promise<Issue | null> {
    const rows = await this.db.select().from(issues).where(eq(issues.jiraKey, jiraKey)).limit(1);
    return rows[0] ? mapIssue(rows[0]) : null;
  }

  async listIssues(): Promise<Issue[]> {
    const rows = await this.db.select().from(issues).orderBy(desc(issues.updatedAt));
    return rows.map(mapIssue);
  }

  async updateIssue(id: string, patch: IssuePatch): Promise<Issue> {
    const rows = await this.db
      .update(issues)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(issues.id, id))
      .returning();
    const row = rows[0];
    if (!row) throw new NotFoundError('issue', id);
    return mapIssue(row);
  }

  async insertRun(input: NewRun): Promise<Run> {
    try {
      return await this.db.transaction(async (tx) => {
        const rows = await tx
          .insert(runs)
          .values({
            issueId: input.issueId,
            parentRunId: input.parentRunId ?? null,
            type: input.type,
            state: input.state ?? 'RECEIVED',
            stateReason: input.stateReason ?? null,
            budgetLimits: input.budgetLimits,
            triggerEventId: input.triggerEventId ?? null,
            startedAt: new Date(),
          })
          .returning();
        const row = rows[0];
        if (!row) throw new Error('insert run returned no row');
        await tx.insert(runEvents).values({
          runId: row.id,
          kind: 'run_created',
          eventType: 'RUN_CREATED',
          stage: 'RECEIVED',
          fromState: null,
          toState: row.state,
          payload: { type: row.type, parentRunId: row.parentRunId },
          actor: 'system',
        });
        return mapRun(row);
      });
    } catch (error) {
      if (isConstraint(error, 'runs_one_active_per_issue')) {
        throw new ActiveRunExistsError(input.issueId);
      }
      throw error;
    }
  }

  async findRunById(id: string): Promise<Run | null> {
    const rows = await this.db.select().from(runs).where(eq(runs.id, id)).limit(1);
    return rows[0] ? mapRun(rows[0]) : null;
  }

  async listRuns(): Promise<Run[]> {
    const rows = await this.db.select().from(runs).orderBy(desc(runs.updatedAt));
    return rows.map(mapRun);
  }

  async listRunsByIssue(issueId: string): Promise<Run[]> {
    const rows = await this.db.select().from(runs).where(eq(runs.issueId, issueId));
    return rows.map(mapRun);
  }

  async findActiveRunByIssue(issueId: string): Promise<Run | null> {
    const rows = await this.db
      .select()
      .from(runs)
      .where(and(eq(runs.issueId, issueId), notInArray(runs.state, [...TERMINAL_STATES])))
      .limit(1);
    return rows[0] ? mapRun(rows[0]) : null;
  }

  async countActiveRunsForProject(jiraProject: string): Promise<number> {
    const rows = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(runs)
      .innerJoin(issues, eq(runs.issueId, issues.id))
      .where(
        and(eq(issues.jiraProject, jiraProject), notInArray(runs.state, [...TERMINAL_STATES])),
      );
    return rows[0]?.count ?? 0;
  }

  async countRunsForProjectSince(jiraProject: string, since: Date): Promise<number> {
    const rows = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(runs)
      .innerJoin(issues, eq(runs.issueId, issues.id))
      .where(and(eq(issues.jiraProject, jiraProject), gte(runs.createdAt, since)));
    return rows[0]?.count ?? 0;
  }

  async listRunsInStates(states: readonly Run['state'][]): Promise<Run[]> {
    if (states.length === 0) return [];
    const rows = await this.db
      .select()
      .from(runs)
      .where(inArray(runs.state, [...states]));
    return rows.map(mapRun);
  }

  async listStuckRuns(now: Date): Promise<Run[]> {
    const rows = await this.db
      .select()
      .from(runs)
      .where(
        and(
          inArray(runs.state, [...RUNNING_STATES]),
          or(isNull(runs.lockExpiresAt), lt(runs.lockExpiresAt, now)),
        ),
      );
    return rows.map(mapRun);
  }

  async setLock(runId: string, lockedBy: string, lockExpiresAt: Date): Promise<void> {
    const rows = await this.db
      .update(runs)
      .set({ lockedBy, lockExpiresAt, updatedAt: new Date() })
      .where(eq(runs.id, runId))
      .returning({ id: runs.id });
    if (!rows[0]) throw new NotFoundError('run', runId);
  }

  async clearLock(runId: string, lockedBy: string): Promise<void> {
    await this.db
      .update(runs)
      .set({ lockedBy: null, lockExpiresAt: null, updatedAt: new Date() })
      .where(and(eq(runs.id, runId), eq(runs.lockedBy, lockedBy)));
  }

  async requestCancel(runId: string): Promise<void> {
    const rows = await this.db
      .update(runs)
      .set({ cancelRequested: true, updatedAt: new Date() })
      .where(eq(runs.id, runId))
      .returning({ id: runs.id });
    if (!rows[0]) throw new NotFoundError('run', runId);
  }

  async addUsage(
    runId: string,
    tokensIn: number,
    tokensOut: number,
    costUsd: number,
  ): Promise<Run> {
    const rows = await this.db
      .update(runs)
      .set({
        tokensIn: sql`${runs.tokensIn} + ${tokensIn}`,
        tokensOut: sql`${runs.tokensOut} + ${tokensOut}`,
        costUsd: sql`${runs.costUsd} + ${costUsd}`,
        updatedAt: new Date(),
      })
      .where(eq(runs.id, runId))
      .returning();
    const row = rows[0];
    if (!row) throw new NotFoundError('run', runId);
    return mapRun(row);
  }

  async commitTransition(input: TransitionWrite): Promise<Run> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const terminal = isTerminal(input.toState);
      const rows = await tx
        .update(runs)
        .set({
          state: input.toState,
          stateReason: input.stateReason === undefined ? undefined : input.stateReason,
          updatedAt: now,
          finishedAt: terminal ? now : input.patch?.finishedAt,
          attemptCounts: input.patch?.attemptCounts,
          tokensIn: input.patch?.tokensIn,
          tokensOut: input.patch?.tokensOut,
          costUsd: input.patch?.costUsd,
          cancelRequested: input.patch?.cancelRequested,
          startedAt: input.patch?.startedAt,
        })
        .where(and(eq(runs.id, input.runId), eq(runs.state, input.fromState)))
        .returning();
      const row = rows[0];
      if (!row) throw new ConcurrentModificationError(input.runId);
      const named = canonicalEvent(input.kind, input.payload);
      await tx.insert(runEvents).values({
        runId: input.runId,
        kind: input.kind,
        eventType: input.eventType ?? named.eventType,
        stage: input.stage ?? named.stage,
        fromState: input.fromState,
        toState: input.toState,
        payload: input.payload ?? {},
        actor: input.actor,
      });
      return mapRun(row);
    });
  }

  async listEvents(runId: string): Promise<RunEvent[]> {
    const rows = await this.db
      .select()
      .from(runEvents)
      .where(eq(runEvents.runId, runId))
      .orderBy(asc(runEvents.position));
    return rows.map(mapEvent);
  }

  async insertArtifact(input: NewArtifact): Promise<Artifact> {
    const rows = await this.db.insert(artifacts).values(input).returning();
    const row = rows[0];
    if (!row) throw new Error('insert artifact returned no row');
    return mapArtifact(row);
  }

  async listArtifacts(issueId: string, kind?: Artifact['kind']): Promise<Artifact[]> {
    const where = kind
      ? and(eq(artifacts.issueId, issueId), eq(artifacts.kind, kind))
      : eq(artifacts.issueId, issueId);
    const rows = await this.db.select().from(artifacts).where(where);
    return rows.map(mapArtifact);
  }

  async listArtifactsByRun(runId: string, kind?: Artifact['kind']): Promise<Artifact[]> {
    const where = kind
      ? and(eq(artifacts.runId, runId), eq(artifacts.kind, kind))
      : eq(artifacts.runId, runId);
    const rows = await this.db.select().from(artifacts).where(where);
    return rows.map(mapArtifact);
  }

  async recordWebhookEvent(
    input: NewWebhookEvent,
  ): Promise<{ inserted: boolean; event: WebhookEvent }> {
    const inserted = await this.db
      .insert(webhookEvents)
      .values(input)
      .onConflictDoNothing({
        target: [webhookEvents.source, webhookEvents.externalEventId],
      })
      .returning();
    const created = inserted[0];
    if (created) return { inserted: true, event: mapWebhook(created) };
    const existing = await this.db
      .select()
      .from(webhookEvents)
      .where(
        and(
          eq(webhookEvents.source, input.source),
          eq(webhookEvents.externalEventId, input.externalEventId),
        ),
      )
      .limit(1);
    const row = existing[0];
    if (!row) throw new Error('webhook conflict but row missing');
    return { inserted: false, event: mapWebhook(row) };
  }

  async markWebhookProcessed(id: string): Promise<void> {
    const rows = await this.db
      .update(webhookEvents)
      .set({ processed: true, updatedAt: new Date() })
      .where(eq(webhookEvents.id, id))
      .returning({ id: webhookEvents.id });
    if (!rows[0]) throw new NotFoundError('webhook_event', id);
  }

  async insertFeedback(input: NewFeedback): Promise<Feedback> {
    const rows = await this.db.insert(feedback).values(input).returning();
    const row = rows[0];
    if (!row) throw new Error('insert feedback returned no row');
    return mapFeedback(row);
  }

  async listFeedback(runId: string): Promise<Feedback[]> {
    const rows = await this.db.select().from(feedback).where(eq(feedback.runId, runId));
    return rows.map(mapFeedback);
  }

  async appendEvent(input: NewRunEvent): Promise<RunEvent> {
    if (input.attempt !== undefined) {
      const existing = await this.listEvents(input.runId);
      const match = existing.find((event) => {
        if (event.eventType !== input.eventType) return false;
        const payload = event.payload;
        return (
          typeof payload === 'object' &&
          payload !== null &&
          'attempt' in payload &&
          (payload as { attempt?: number }).attempt === input.attempt
        );
      });
      if (match) return match;
    }
    const rows = await this.db
      .insert(runEvents)
      .values({
        runId: input.runId,
        kind: input.kind,
        eventType: input.eventType,
        stage: input.stage,
        fromState: input.fromState ?? null,
        toState: input.toState ?? null,
        payload: input.payload ?? {},
        actor: input.actor,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error('append event returned no row');
    return mapEvent(row);
  }

  async insertContextSnapshot(input: NewContextSnapshot): Promise<ContextSnapshot> {
    const inserted = await this.db
      .insert(contextSnapshots)
      .values({
        runId: input.runId,
        issueId: input.issueId,
        stage: input.stage,
        attempt: input.attempt,
        inputArtifactIds: input.inputArtifactIds,
        specVersion: input.specVersion,
        specSha256: input.specSha256,
        repositoryCommit: input.repositoryCommit,
        knowledgeVersion: input.knowledgeVersion,
        promptVersion: input.promptVersion,
        model: input.model,
        modelConfig: input.modelConfig,
      })
      .onConflictDoNothing({
        target: [contextSnapshots.runId, contextSnapshots.stage, contextSnapshots.attempt],
      })
      .returning();
    const created = inserted[0];
    if (created) return mapSnapshot(created);
    const rows = await this.db
      .select()
      .from(contextSnapshots)
      .where(
        and(
          eq(contextSnapshots.runId, input.runId),
          eq(contextSnapshots.stage, input.stage),
          eq(contextSnapshots.attempt, input.attempt),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) throw new Error('context snapshot conflict but row missing');
    return mapSnapshot(row);
  }

  async listContextSnapshots(runId: string): Promise<ContextSnapshot[]> {
    const rows = await this.db
      .select()
      .from(contextSnapshots)
      .where(eq(contextSnapshots.runId, runId))
      .orderBy(asc(contextSnapshots.createdAt));
    return rows.map(mapSnapshot);
  }

  async insertPromptUsage(input: NewPromptUsage): Promise<PromptUsage> {
    const inserted = await this.db
      .insert(promptUsages)
      .values({
        runId: input.runId,
        stage: input.stage,
        prompt: input.prompt,
        callIndex: input.callIndex,
        model: input.model,
        estimatedInputTokens: input.estimatedInputTokens,
        estimatedOutputTokens: input.estimatedOutputTokens,
        actualInputTokens: input.actualInputTokens,
        actualOutputTokens: input.actualOutputTokens,
        costUsd: input.costUsd,
      })
      .returning();
    const row = inserted[0];
    if (!row) throw new Error('insert prompt usage returned no row');
    return mapPromptUsage(row);
  }

  async listPromptUsages(runId: string): Promise<PromptUsage[]> {
    const rows = await this.db
      .select()
      .from(promptUsages)
      .where(eq(promptUsages.runId, runId))
      .orderBy(asc(promptUsages.callIndex), asc(promptUsages.createdAt));
    return rows.map(mapPromptUsage);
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
    return this.db.transaction(async (tx) => {
      const found = await tx
        .select()
        .from(projectKnowledge)
        .where(
          and(
            eq(projectKnowledge.projectKey, input.projectKey),
            eq(projectKnowledge.slug, input.slug),
          ),
        )
        .limit(1);
      const parent =
        found[0] ??
        (
          await tx
            .insert(projectKnowledge)
            .values({
              projectKey: input.projectKey,
              slug: input.slug,
              source: input.source,
            })
            .returning()
        )[0];
      if (!parent) throw new Error('insert project knowledge returned no row');
      const versions = await tx
        .select()
        .from(projectKnowledgeVersions)
        .where(eq(projectKnowledgeVersions.knowledgeId, parent.id))
        .orderBy(desc(projectKnowledgeVersions.version))
        .limit(1);
      const latest = versions[0];
      if (latest && latest.contentSha256 === contentSha256) {
        return mapKnowledge(parent, latest);
      }
      const inserted = await tx
        .insert(projectKnowledgeVersions)
        .values({
          knowledgeId: parent.id,
          version: (latest?.version ?? 0) + 1,
          title: input.title,
          content: input.content,
          contentSha256,
        })
        .returning();
      const version = inserted[0];
      if (!version) throw new Error('insert project knowledge version returned no row');
      return mapKnowledge(parent, version);
    });
  }

  async listProjectKnowledge(projectKey: string): Promise<ProjectKnowledge[]> {
    const parents = await this.db
      .select()
      .from(projectKnowledge)
      .where(eq(projectKnowledge.projectKey, projectKey));
    const items: ProjectKnowledge[] = [];
    for (const parent of parents) {
      const versions = await this.db
        .select()
        .from(projectKnowledgeVersions)
        .where(eq(projectKnowledgeVersions.knowledgeId, parent.id))
        .orderBy(desc(projectKnowledgeVersions.version))
        .limit(1);
      const latest = versions[0];
      if (latest) items.push(mapKnowledge(parent, latest));
    }
    return items;
  }
}

function mapPromptUsage(row: typeof promptUsages.$inferSelect): PromptUsage {
  return {
    id: row.id,
    runId: row.runId,
    stage: row.stage,
    prompt: row.prompt,
    callIndex: row.callIndex,
    model: row.model,
    estimatedInputTokens: Number(row.estimatedInputTokens),
    estimatedOutputTokens: Number(row.estimatedOutputTokens),
    actualInputTokens: Number(row.actualInputTokens),
    actualOutputTokens: Number(row.actualOutputTokens),
    costUsd: Number(row.costUsd),
    createdAt: row.createdAt,
  };
}

function mapSnapshot(row: typeof contextSnapshots.$inferSelect): ContextSnapshot {
  return {
    id: row.id,
    runId: row.runId,
    issueId: row.issueId,
    stage: row.stage,
    attempt: row.attempt,
    inputArtifactIds: row.inputArtifactIds,
    specVersion: row.specVersion,
    specSha256: row.specSha256,
    repositoryCommit: row.repositoryCommit,
    knowledgeVersion: row.knowledgeVersion,
    promptVersion: row.promptVersion,
    model: row.model,
    modelConfig: row.modelConfig,
    createdAt: row.createdAt,
  };
}

function mapKnowledge(
  parent: typeof projectKnowledge.$inferSelect,
  version: typeof projectKnowledgeVersions.$inferSelect,
): ProjectKnowledge {
  return {
    id: version.id,
    projectKey: parent.projectKey,
    slug: parent.slug,
    version: version.version,
    title: version.title,
    source: parent.source,
    content: version.content,
    contentSha256: version.contentSha256,
    createdAt: version.createdAt,
  };
}
