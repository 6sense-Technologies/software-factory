import type { RunState } from '../domain/states.js';
import type { Run } from '../domain/types.js';
import type { FactoryStore } from '../ports/repository.js';
import type { ArtifactStore } from '../ports/artifacts.js';
import type { EmbeddingClient } from '../ports/embeddings.js';
import type { LlmClient } from '../ports/llm.js';
import type { ProjectConfig } from '../config/schema.js';
import type { ScmPort } from '../ports/scm.js';
import { authorizedSpec, rejectedSpec } from './approval.js';
import { assembleContext, createContextSnapshot, validateContext } from './context-assembler.js';
import { stageAttempt, type StageContext } from './context-types.js';
import { orderByPosition, payloadReason } from './events.js';
import {
  discoveryArtifactVersion,
  extractDiscovery,
  formatDiscovery,
} from './sources/discoveries.js';

export interface OpenStageDeps {
  store: FactoryStore;
  artifacts: ArtifactStore;
  project: ProjectConfig;
  issueKey: string;
  scm: ScmPort;
  modelStrong: string;
  modelCheap: string;
  embeddings?: EmbeddingClient | null;
  issueSummary?: string;
  issueDescription?: string;
}

export interface StageBlock {
  type: 'approval_invalidated' | 'escalate';
  reason: string;
}

export async function openStage(
  run: Run,
  deps: OpenStageDeps,
): Promise<{ context: StageContext; block: StageBlock | null }> {
  if (run.state === 'SPEC_RUNNING') await recordRejection(deps.store, run);
  if (
    run.state === 'BUILD_RUNNING' ||
    run.state === 'TEST_RUNNING' ||
    run.state === 'CI_RUNNING' ||
    run.state === 'PR_OPENING'
  ) {
    await recordApproval(deps.store, run);
  }
  let commit: string | null = null;
  try {
    commit = await deps.scm.head();
  } catch {
    commit = null;
  }
  const context = await assembleContext(run.id, {
    store: deps.store,
    artifacts: deps.artifacts,
    project: deps.project,
    issueKey: deps.issueKey,
    commit,
    model: modelFor(run.state, deps),
    embeddings: deps.embeddings,
    issueSummary: deps.issueSummary,
    issueDescription: deps.issueDescription,
  });
  const errors = validateContext(context);
  await createContextSnapshot(deps.store, context);
  const block =
    errors.length === 0
      ? null
      : {
          type: blockType(run.state, errors),
          reason: errors.join('; '),
        };
  if (!block && (run.state === 'BUILD_RUNNING' || run.state === 'TEST_RUNNING')) {
    await deps.store.appendEvent({
      runId: run.id,
      kind: 'stage_started',
      eventType: run.state === 'BUILD_RUNNING' ? 'BUILD_STARTED' : 'TEST_STARTED',
      stage: run.state,
      actor: 'system',
      payload: { attempt: context.attempt },
      attempt: context.attempt,
    });
  }
  return { context, block };
}

export function shouldRecordDiscovery(state: RunState): boolean {
  return (
    state === 'SPEC_RUNNING' ||
    state === 'BUILD_RUNNING' ||
    state === 'TEST_RUNNING' ||
    state === 'CI_RUNNING'
  );
}

export async function recordStageDiscovery(input: {
  run: Run;
  llm: LlmClient;
  model: string;
  outputs: string;
  context?: StageContext;
  store: FactoryStore;
}): Promise<{ kind: 'discovery'; version: number; ext: 'json'; content: string } | null> {
  if (!shouldRecordDiscovery(input.run.state)) return null;
  if (input.outputs.trim().length === 0) return null;
  const existing = await input.store.listArtifactsByRun(input.run.id, 'discovery');
  const record = await extractDiscovery({
    llm: input.llm,
    model: input.model,
    stage: input.run.state,
    attempt: stageAttempt(input.run),
    outputs: input.outputs,
    context: input.context,
  });
  return {
    kind: 'discovery',
    version: discoveryArtifactVersion(existing.length),
    ext: 'json',
    content: formatDiscovery(record),
  };
}

async function recordApproval(store: FactoryStore, run: Run): Promise<void> {
  const specs = await store.listArtifactsByRun(run.id, 'spec');
  const events = await store.listEvents(run.id);
  const target = authorizedSpec(specs, events);
  if (!target) return;
  const existing = await store.listFeedback(run.id);
  const already = existing.some(
    (item) =>
      item.gate === 'spec' &&
      item.decision === 'approved' &&
      item.specVersion === target.version &&
      item.specSha256 === target.sha256,
  );
  if (already) return;
  const approval = orderByPosition(events)
    .filter((event) => event.kind === 'spec_approved')
    .at(-1);
  await store.insertFeedback({
    runId: run.id,
    gate: 'spec',
    decision: 'approved',
    comment: payloadReason(approval?.payload) ?? 'spec approved',
    actor: approval?.actor ?? 'system',
    specVersion: target.version,
    specSha256: target.sha256,
    externalEventId: run.triggerEventId,
  });
}

async function recordRejection(store: FactoryStore, run: Run): Promise<void> {
  const specs = await store.listArtifactsByRun(run.id, 'spec');
  const events = await store.listEvents(run.id);
  const rejected = rejectedSpec(specs, events);
  if (!rejected) return;
  const existing = await store.listFeedback(run.id);
  const already = existing.some(
    (item) =>
      item.gate === 'spec' &&
      item.decision === 'rejected' &&
      item.specVersion === rejected.version &&
      item.specSha256 === rejected.sha256,
  );
  if (already) return;
  const event = orderByPosition(events)
    .filter((item) => item.kind === 'spec_rejected')
    .at(-1);
  await store.insertFeedback({
    runId: run.id,
    gate: 'spec',
    decision: 'rejected',
    comment: rejected.comment,
    actor: event?.actor ?? 'jira:human',
    specVersion: rejected.version,
    specSha256: rejected.sha256,
    externalEventId: run.triggerEventId,
  });
}

function modelFor(state: RunState, deps: OpenStageDeps): string {
  if (state === 'INPUT_CHECK' || state === 'CI_RUNNING' || state === 'PR_OPENING') {
    return deps.modelCheap;
  }
  return deps.modelStrong;
}

function blockType(state: RunState, errors: readonly string[]): StageBlock['type'] {
  const approval = errors.some(
    (error) => error.includes('approval') || error.includes('specification'),
  );
  if (approval && state === 'BUILD_RUNNING') return 'approval_invalidated';
  return 'escalate';
}
