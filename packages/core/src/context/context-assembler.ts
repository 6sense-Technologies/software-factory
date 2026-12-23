import type { ArtifactKind } from '../domain/states.js';
import { FactoryError } from '../domain/errors.js';
import type { Artifact, RunEvent } from '../domain/types.js';
import type { ArtifactStore } from '../ports/artifacts.js';
import type { EmbeddingClient } from '../ports/embeddings.js';
import type { FactoryStore } from '../ports/repository.js';
import type { ProjectConfig } from '../config/schema.js';
import { approvalAuthorizes, rejectedSpec } from './approval.js';
import {
  isolateArtifacts,
  isolateKnowledge,
  loadLatestText,
  loadRunContext,
  loadTextArtifact,
  toArtifactView,
} from './context-store.js';
import { selectRelevantContext } from './context-relevance.js';
import {
  PROMPT_VERSION,
  contextBudgetFor,
  knowledgeVersion,
  stageAttempt,
  type ApprovalView,
  type ContextItem,
  type KnowledgeView,
  type StageContext,
  type TextArtifact,
} from './context-types.js';
import { hashContext } from './context-versioning.js';
import { orderByPosition, payloadReason } from './events.js';
import { loadArtifactSource } from './sources/artifacts.js';
import { loadDiscoverySource } from './sources/discoveries.js';
import { loadJiraSource } from './sources/jira.js';
import { loadKnowledgeSource } from './sources/project-knowledge.js';

export interface AssembleDeps {
  store: FactoryStore;
  artifacts: ArtifactStore;
  project: ProjectConfig;
  issueKey: string;
  commit: string | null;
  model: string;
  embeddings?: EmbeddingClient | null;
  issueSummary?: string;
  issueDescription?: string;
  budget?: number;
}

export async function assembleContext(runId: string, deps: AssembleDeps): Promise<StageContext> {
  const loaded = await loadRunContext(runId, deps);
  if (loaded.issue.jiraKey !== deps.issueKey) {
    throw new FactoryError('jira issue does not match the run');
  }
  const rows = isolateArtifacts(loaded.artifacts, loaded.run.id, loaded.issue.id);
  if (rows.length !== loaded.artifacts.length) {
    throw new FactoryError('artifact belongs to another run');
  }
  const knowledge = isolateKnowledge(loaded.knowledge, loaded.issue.jiraProject);
  if (knowledge.length !== loaded.knowledge.length) {
    throw new FactoryError('project knowledge crosses a project boundary');
  }
  const events = orderByPosition(loaded.events);
  const jira = await loadJiraSource({
    issueKey: loaded.issue.jiraKey,
    summary: deps.issueSummary,
    description: deps.issueDescription,
    artifacts: rows,
    files: deps.artifacts,
  });
  const stageArtifacts = await loadArtifactSource(rows, deps.artifacts);
  const discoveries = await loadDiscoverySource(rows, deps.artifacts);
  const knowledgeItems = loadKnowledgeSource(knowledge);
  const specRow = stageArtifacts.spec;
  const approved = matchingApproval(loaded.feedback, specRow);
  const rejection = rejectedSpec(rows, events);
  const rejectedRow = rejection
    ? rows.find(
        (row) =>
          row.kind === 'spec' &&
          row.version === rejection.version &&
          row.sha256 === rejection.sha256,
      )
    : undefined;
  const rejectedSpecArtifact = rejectedRow
    ? await loadTextArtifact(deps.artifacts, rejectedRow)
    : null;
  const failure = previousFailure(events);
  const change = changeRequest(events);
  const eventItems = eventCandidates(failure, change, rejection?.comment ?? null);
  const candidates = [
    ...jira.items,
    ...stageArtifacts.items,
    ...discoveries,
    ...knowledgeItems,
    ...eventItems,
    ...(rejectedSpecArtifact
      ? [
          {
            id: rejectedSpecArtifact.ref.id,
            kind: 'spec',
            role: 'referenced' as const,
            version: rejectedSpecArtifact.ref.version,
            sha256: rejectedSpecArtifact.ref.sha256,
            provenance: `artifact:spec:v${rejectedSpecArtifact.ref.version}`,
            text: rejectedSpecArtifact.text,
            required: loaded.run.state === 'SPEC_RUNNING',
            score: 1,
            truncated: false,
            artifact: rejectedSpecArtifact,
          },
        ]
      : []),
  ];
  const query = [
    loaded.run.state,
    deps.issueSummary ?? '',
    stageArtifacts.spec?.text.slice(0, 800) ?? '',
    failure ?? '',
    change ?? '',
  ]
    .filter((part) => part.length > 0)
    .join('\n');
  const budget = deps.budget ?? contextBudgetFor(loaded.run.state);
  const selected = await selectRelevantContext({
    stage: loaded.run.state,
    query,
    candidates,
    budget,
    embeddings: deps.embeddings,
    previousFailure: failure,
    changeRequest: change,
    rejectionComment: rejection?.comment ?? null,
  });
  const selectedKnowledge = selected.selected
    .map((item) => item.knowledge)
    .filter((item): item is KnowledgeView => Boolean(item));
  const repo = deps.project.repos[0];
  const testReport = failure
    ? await loadLatestText(deps.artifacts, rows, 'test_report')
    : stageArtifacts.testReport;
  const ciReport =
    failure?.startsWith('CI_FAILED') || failure?.startsWith('ci_failed')
      ? await loadLatestText(deps.artifacts, rows, 'ci_report')
      : stageArtifacts.ciReport;
  return {
    runId: loaded.run.id,
    issueId: loaded.issue.id,
    issueKey: loaded.issue.jiraKey,
    projectKey: loaded.issue.jiraProject,
    parentRunId: loaded.run.parentRunId,
    stage: loaded.run.state,
    attempt: stageAttempt(loaded.run),
    inputSnapshot: jira.snapshot,
    inputReport: jira.report,
    spec: stageArtifacts.spec,
    approval: approved,
    rejectedSpec: rejectedSpecArtifact,
    rejectionComment: rejection?.comment ?? null,
    repository: {
      repo: loaded.issue.repo ?? repo?.repo ?? null,
      baseBranch: loaded.issue.baseBranch ?? repo?.base_branch ?? null,
      workBranch: loaded.issue.workBranch,
      commit: deps.commit,
    },
    knowledge: selectedKnowledge,
    knowledgeVersion: knowledgeVersion(selectedKnowledge),
    artifacts: rows.map(toArtifactView),
    previousAttemptSummary: failure
      ? [
          failure,
          testReport ? `Previous test report:\n${testReport.text.slice(0, 4_000)}` : '',
          ciReport ? `Previous CI report:\n${ciReport.text.slice(0, 4_000)}` : '',
        ]
          .filter((part) => part.length > 0)
          .join('\n')
      : null,
    changeRequest: change,
    testReport: stageArtifacts.testReport,
    diff: stageArtifacts.diff,
    buildSummary: stageArtifacts.buildSummary,
    ciReport: stageArtifacts.ciReport,
    promptVersion: PROMPT_VERSION,
    model: deps.model,
    items: selected.selected,
    omitted: selected.omitted,
    contextSha256: hashContext(selected.selected),
    tokenEstimate: selected.tokenEstimate,
    budget,
    retrievalMode: selected.retrievalMode,
  };
}

export async function retrieveArtifacts(
  store: FactoryStore,
  runId: string,
  kinds?: readonly ArtifactKind[],
): Promise<Artifact[]> {
  const run = await store.findRunById(runId);
  const rows = await store.listArtifactsByRun(runId);
  return rows.filter(
    (row) =>
      row.runId === runId &&
      (!run || row.issueId === run.issueId) &&
      (!kinds || kinds.includes(row.kind)),
  );
}

export async function getProjectKnowledge(
  store: FactoryStore,
  projectKey: string,
): Promise<KnowledgeView[]> {
  const rows = await store.listProjectKnowledge(projectKey);
  return isolateKnowledge(rows, projectKey);
}

export function getPreviousAttemptSummary(events: readonly RunEvent[]): string | null {
  return previousFailure(orderByPosition(events));
}

export function validateContext(ctx: StageContext): string[] {
  const errors: string[] = [];
  if (ctx.artifacts.some((item) => item.issueId !== ctx.issueId || item.runId !== ctx.runId)) {
    errors.push('artifact belongs to another run');
  }
  if (ctx.knowledge.some((item) => item.projectKey !== ctx.projectKey)) {
    errors.push('project knowledge crosses a project boundary');
  }
  if (ctx.stage === 'SPEC_RUNNING' && !ctx.inputSnapshot && !ctx.inputReport) {
    errors.push('missing jira input snapshot');
  }
  const needsApproval =
    ctx.stage === 'BUILD_RUNNING' ||
    ctx.stage === 'TEST_RUNNING' ||
    ctx.stage === 'CI_RUNNING' ||
    ctx.stage === 'PR_OPENING';
  if (needsApproval) {
    if (!ctx.spec) errors.push('missing approved specification');
    else if (
      !approvalAuthorizes(
        ctx.approval
          ? {
              decision: ctx.approval.decision,
              specVersion: ctx.approval.specVersion,
              specSha256: ctx.approval.specSha256,
            }
          : null,
        { version: ctx.spec.ref.version, sha256: ctx.spec.ref.sha256 },
      )
    ) {
      errors.push('approval does not match the specification version');
    }
  }
  if ((ctx.stage === 'TEST_RUNNING' || ctx.stage === 'PR_OPENING') && !ctx.diff) {
    errors.push('missing diff');
  }
  if (ctx.stage === 'PR_OPENING') {
    if (!ctx.testReport) errors.push('missing test report');
    if (!ctx.ciReport) errors.push('missing ci report');
  }
  return errors;
}

export async function createContextSnapshot(store: FactoryStore, ctx: StageContext): Promise<void> {
  await store.insertContextSnapshot({
    runId: ctx.runId,
    issueId: ctx.issueId,
    stage: ctx.stage,
    attempt: ctx.attempt,
    inputArtifactIds: ctx.artifacts.map((item) => item.id),
    specVersion: ctx.spec?.ref.version ?? null,
    specSha256: ctx.spec?.ref.sha256 ?? null,
    repositoryCommit: ctx.repository.commit,
    knowledgeVersion: ctx.knowledgeVersion.length > 0 ? ctx.knowledgeVersion : null,
    promptVersion: ctx.promptVersion,
    model: ctx.model.length > 0 ? ctx.model : null,
    modelConfig: {
      promptVersion: ctx.promptVersion,
      contextSha256: ctx.contextSha256,
      selected: ctx.items.map((item) => ({
        id: item.id,
        kind: item.kind,
        version: item.version,
        sha256: item.sha256,
        provenance: item.provenance,
      })),
      omitted: ctx.omitted,
      tokenEstimate: ctx.tokenEstimate,
      retrievalMode: ctx.retrievalMode,
    },
  });
}

function eventCandidates(
  failure: string | null,
  change: string | null,
  rejection: string | null,
): ContextItem[] {
  const items: ContextItem[] = [];
  if (failure) {
    items.push(eventItem('previous-failure', failure, 'event:previous-failure'));
  }
  if (change) items.push(eventItem('change-request', change, 'event:change-request'));
  if (rejection) items.push(eventItem('rejection', rejection, 'event:spec-rejection'));
  return items;
}

function eventItem(kind: string, text: string, provenance: string): ContextItem {
  return {
    id: provenance,
    kind: 'event',
    role: 'received',
    version: 1,
    sha256: text,
    provenance,
    text,
    required: false,
    score: 1,
    truncated: false,
  };
}

function previousFailure(events: readonly RunEvent[]): string | null {
  const last = [...events]
    .reverse()
    .find((event) => event.kind === 'tests_failed' || event.kind === 'ci_failed');
  if (!last) return null;
  const reason = payloadReason(last.payload);
  return `${last.eventType ?? last.kind}${reason ? `: ${reason}` : ''}`;
}

function changeRequest(events: readonly RunEvent[]): string | null {
  const last = [...events].reverse().find((event) => event.kind === 'change_requested');
  return last ? payloadReason(last.payload) : null;
}

function matchingApproval(
  feedback: Awaited<ReturnType<FactoryStore['listFeedback']>>,
  spec: TextArtifact | null,
): ApprovalView | null {
  if (!spec) return null;
  const match = [...feedback]
    .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
    .reverse()
    .find(
      (item) =>
        item.gate === 'spec' &&
        item.decision === 'approved' &&
        item.specVersion === spec.ref.version &&
        item.specSha256 === spec.ref.sha256,
    );
  if (!match || match.specVersion === null || match.specSha256 === null) return null;
  return {
    id: match.id,
    decision: 'approved',
    specVersion: match.specVersion,
    specSha256: match.specSha256,
    actor: match.actor,
    comment: match.comment,
    createdAt: match.createdAt.toISOString(),
    externalEventId: match.externalEventId,
  };
}
