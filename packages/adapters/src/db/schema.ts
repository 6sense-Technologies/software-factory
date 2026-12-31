import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { AttemptCounts, BudgetLimits } from '@factory/core';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const issues = pgTable(
  'issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jiraKey: text('jira_key').notNull(),
    jiraProject: text('jira_project').notNull(),
    repo: text('repo'),
    baseBranch: text('base_branch'),
    workBranch: text('work_branch'),
    prUrl: text('pr_url'),
    prNumber: integer('pr_number'),
    currentSpecVersion: integer('current_spec_version').notNull().default(0),
    status: text('status').notNull().default('active'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('issues_jira_key_unique').on(t.jiraKey),
    index('issues_jira_project_idx').on(t.jiraProject),
    index('issues_status_idx').on(t.status),
  ],
);

export const runs = pgTable(
  'runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    issueId: uuid('issue_id')
      .notNull()
      .references(() => issues.id),
    parentRunId: uuid('parent_run_id').references((): AnyPgColumn => runs.id),
    type: text('type').notNull(),
    state: text('state').notNull(),
    stateReason: text('state_reason'),
    attemptCounts: jsonb('attempt_counts')
      .$type<AttemptCounts>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    budgetLimits: jsonb('budget_limits').$type<BudgetLimits>().notNull(),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6, mode: 'number' }).notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    lockedBy: text('locked_by'),
    lockExpiresAt: timestamp('lock_expires_at', { withTimezone: true }),
    cancelRequested: boolean('cancel_requested').notNull().default(false),
    triggerEventId: text('trigger_event_id'),
    ...timestamps,
  },
  (t) => [
    index('runs_issue_id_idx').on(t.issueId),
    index('runs_parent_run_id_idx').on(t.parentRunId),
    index('runs_state_idx').on(t.state),
    index('runs_lock_expires_at_idx').on(t.lockExpiresAt),
    index('runs_trigger_event_id_idx').on(t.triggerEventId),
    uniqueIndex('runs_one_active_per_issue')
      .on(t.issueId)
      .where(sql`${t.state} not in ('DONE', 'CLOSED', 'CANCELLED', 'FAILED')`),
  ],
);

export const runEvents = pgTable(
  'run_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id),
    kind: text('kind').notNull(),
    fromState: text('from_state'),
    toState: text('to_state'),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    actor: text('actor').notNull(),
    eventType: text('event_type'),
    stage: text('stage'),
    position: bigint('position', { mode: 'number' })
      .notNull()
      .default(sql`nextval('run_events_position_seq')`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('run_events_run_id_idx').on(t.runId),
    check('run_events_actor_len', sql`char_length(${t.actor}) between 1 and 200`),
  ],
);

export const artifacts = pgTable(
  'artifacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id),
    issueId: uuid('issue_id')
      .notNull()
      .references(() => issues.id),
    kind: text('kind').notNull(),
    version: integer('version').notNull(),
    storagePath: text('storage_path').notNull(),
    sha256: text('sha256').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    ...timestamps,
  },
  (t) => [
    index('artifacts_run_id_idx').on(t.runId),
    index('artifacts_issue_id_idx').on(t.issueId),
    index('artifacts_kind_idx').on(t.kind),
    uniqueIndex('artifacts_run_kind_version_unique').on(t.runId, t.kind, t.version),
  ],
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: text('source').notNull(),
    externalEventId: text('external_event_id').notNull(),
    payloadHash: text('payload_hash').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processed: boolean('processed').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('webhook_events_source_external_unique').on(t.source, t.externalEventId),
    index('webhook_events_processed_idx').on(t.processed),
  ],
);

export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id),
    gate: text('gate').notNull(),
    decision: text('decision').notNull(),
    comment: text('comment').notNull(),
    actor: text('actor').notNull(),
    specVersion: integer('spec_version'),
    specSha256: text('spec_sha256'),
    externalEventId: text('external_event_id'),
    ...timestamps,
  },
  (t) => [index('feedback_run_id_idx').on(t.runId)],
);

export const contextSnapshots = pgTable(
  'context_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id),
    issueId: uuid('issue_id')
      .notNull()
      .references(() => issues.id),
    stage: text('stage').notNull(),
    attempt: integer('attempt').notNull(),
    inputArtifactIds: jsonb('input_artifact_ids')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    specVersion: integer('spec_version'),
    specSha256: text('spec_sha256'),
    repositoryCommit: text('repository_commit'),
    knowledgeVersion: text('knowledge_version'),
    promptVersion: text('prompt_version').notNull(),
    model: text('model'),
    modelConfig: jsonb('model_config')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('context_snapshots_run_stage_attempt_unique').on(t.runId, t.stage, t.attempt),
    index('context_snapshots_issue_id_idx').on(t.issueId),
  ],
);

export const promptUsages = pgTable(
  'prompt_usages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id),
    stage: text('stage').notNull(),
    prompt: text('prompt').notNull(),
    callIndex: integer('call_index').notNull(),
    model: text('model').notNull(),
    estimatedInputTokens: integer('estimated_input_tokens').notNull(),
    estimatedOutputTokens: integer('estimated_output_tokens').notNull(),
    actualInputTokens: integer('actual_input_tokens').notNull(),
    actualOutputTokens: integer('actual_output_tokens').notNull(),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6, mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('prompt_usages_run_id_idx').on(t.runId),
    uniqueIndex('prompt_usages_run_call_unique').on(t.runId, t.callIndex),
  ],
);

export const projectKnowledge = pgTable(
  'project_knowledge',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectKey: text('project_key').notNull(),
    slug: text('slug').notNull(),
    source: text('source').notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex('project_knowledge_project_slug_unique').on(t.projectKey, t.slug)],
);

export const projectKnowledgeVersions = pgTable(
  'project_knowledge_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    knowledgeId: uuid('knowledge_id')
      .notNull()
      .references(() => projectKnowledge.id),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    contentSha256: text('content_sha256').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('project_knowledge_versions_knowledge_version_unique').on(t.knowledgeId, t.version),
    check('project_knowledge_content_len', sql`char_length(${t.content}) between 1 and 20000`),
  ],
);
