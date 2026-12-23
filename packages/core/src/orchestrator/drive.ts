import { sha256 } from '../context/hash.js';
import { openStage, recordStageDiscovery } from '../context/open.js';
import type { EmbeddingClient } from '../ports/embeddings.js';
import { isTerminal, isWaitState } from '../domain/states.js';
import type { Artifact, Run } from '../domain/types.js';
import type { FactoryStore } from '../ports/repository.js';
import { commentMarker, upsertMarkedComment, type JiraPort } from '../ports/jira.js';
import { stageFor, type PipelinePorts, type SavedArtifact } from '../stages/pipeline.js';
import { transition, type TransitionEvent } from './transition.js';
import { redactSecrets } from '../security/secrets.js';
import { statusNameFor, type StatusMap } from './status.js';

export interface DriveDeps extends PipelinePorts {
  store: FactoryStore;
  jira: JiraPort;
  statuses: StatusMap;
  secretValues?: readonly string[];
  embeddings?: EmbeddingClient | null;
  onArtifact?: (run: Run, artifact: SavedArtifact) => Promise<void>;
}

function withAttempt(run: Run, event: TransitionEvent): TransitionEvent {
  if (event.type !== 'tests_failed' && event.type !== 'ci_failed') return event;
  const used = (run.attemptCounts.build ?? 0) + 1;
  if (used >= run.budgetLimits.maxAttempts) {
    return {
      type: 'retries_exhausted',
      actor: 'system',
      reason: event.reason ?? 'attempts exhausted',
    };
  }
  return event;
}

export async function driveRun(runId: string, deps: DriveDeps): Promise<Run> {
  let run = await deps.store.findRunById(runId);
  if (!run) throw new Error(`run ${runId} not found`);
  if (run.state === 'RECEIVED') {
    const started = await transition(run, { type: 'start', actor: 'system' }, deps.store);
    run = started.run;
  }
  while (!isWaitState(run.state) && !isTerminal(run.state)) {
    const latest = await deps.store.findRunById(run.id);
    if (!latest) throw new Error(`run ${run.id} disappeared`);
    run = latest;
    if (run.cancelRequested) {
      const cancelled = await transition(
        run,
        { type: 'cancel', actor: 'system', reason: 'cancel requested' },
        deps.store,
      );
      await applyEffects(cancelled.run, cancelled.sideEffects, deps);
      return cancelled.run;
    }
    if (run.costUsd > run.budgetLimits.maxCostUsd) {
      const stopped = await transition(
        run,
        { type: 'escalate', actor: 'system', reason: 'cost budget exceeded' },
        deps.store,
      );
      await applyEffects(stopped.run, stopped.sideEffects, deps);
      return stopped.run;
    }
    const needsSandbox =
      run.state === 'BUILD_RUNNING' || run.state === 'TEST_RUNNING' || run.state === 'CI_RUNNING';
    const repo = deps.project.repos[0];
    const opened = await openStage(run, {
      store: deps.store,
      artifacts: deps.artifacts,
      project: deps.project,
      issueKey: deps.issue.key,
      scm: deps.scm,
      modelStrong: deps.modelStrong,
      modelCheap: deps.modelCheap,
      embeddings: deps.embeddings,
      issueSummary: deps.issue.summary,
      issueDescription: deps.issue.description,
    });
    if (needsSandbox && !opened.block) {
      await deps.sandbox.start({
        image: repo?.sandbox_image ?? 'factory-sandbox:node22',
        repoUrl: `https://github.com/${repo?.repo ?? 'org/repo'}.git`,
        ref: repo?.base_branch ?? 'main',
        limits: { cpus: 1, memoryMb: 1024, pids: 256, diskMb: 1536 },
        ...(deps.workspaceDir ? { syncDir: deps.workspaceDir } : {}),
        network: 'none',
        labels: { runId: run.id, stage: run.state, createdAt: new Date().toISOString() },
      });
    }
    let outcome;
    try {
      outcome = opened.block
        ? {
            event: {
              type: opened.block.type,
              actor: 'system' as const,
              reason: opened.block.reason,
            },
            artifacts: [],
          }
        : await stageFor(run, { ...deps, context: opened.context });
    } finally {
      if (needsSandbox && !opened.block) await deps.sandbox.destroy();
    }
    if (!opened.block) {
      const discovery = await recordStageDiscovery({
        run,
        llm: deps.llm,
        model: deps.modelCheap,
        outputs: outcome.artifacts.map((artifact) => artifact.content).join('\n\n'),
        context: opened.context,
        store: deps.store,
      });
      if (discovery) outcome.artifacts.push(discovery);
    }
    const saved: Array<{ kind: string; version: number; sha256: string }> = [];
    for (const artifact of outcome.artifacts) {
      const row = await persistArtifact(run, artifact, deps);
      if (!row) continue;
      saved.push({ kind: row.kind, version: row.version, sha256: row.sha256 });
      if (row.kind === 'spec') {
        await deps.store.updateIssue(run.issueId, { currentSpecVersion: row.version });
      }
    }
    const event = withAttempt(run, outcome.event);
    const attemptCounts = { ...run.attemptCounts };
    if (run.state === 'INPUT_CHECK') attemptCounts.input = (run.attemptCounts.input ?? 0) + 1;
    if (run.state === 'SPEC_RUNNING') attemptCounts.spec = (run.attemptCounts.spec ?? 0) + 1;
    if (run.state === 'BUILD_RUNNING') {
      attemptCounts.buildGeneration = (run.attemptCounts.buildGeneration ?? 0) + 1;
    }
    if (event.type === 'tests_failed' || event.type === 'ci_failed') {
      attemptCounts.build = (run.attemptCounts.build ?? 0) + 1;
    }
    const moved = await transition(
      run,
      { ...event, payload: { ...(event.payload ?? {}), artifacts: saved } },
      {
        async commitTransition(input) {
          return deps.store.commitTransition({ ...input, patch: { attemptCounts } });
        },
      },
    );
    await applyEffects(moved.run, moved.sideEffects, deps);
    run = moved.run;
  }
  return run;
}

async function persistArtifact(
  run: Run,
  artifact: SavedArtifact,
  deps: DriveDeps,
): Promise<Artifact | null> {
  const content = Buffer.from(artifact.content);
  const hash = sha256(content);
  const existing = await deps.store.listArtifactsByRun(run.id, artifact.kind);
  const same = existing.find((item) => item.version === artifact.version);
  if (same?.sha256 === hash) return same;
  const version = same
    ? existing.reduce((max, item) => Math.max(max, item.version), 0) + 1
    : artifact.version;
  try {
    const ref = await deps.artifacts.put({
      issueKey: deps.issue.key,
      runId: run.id,
      kind: artifact.kind,
      version,
      ext: artifact.ext,
      content,
    });
    return await deps.store.insertArtifact({
      runId: run.id,
      issueId: run.issueId,
      kind: artifact.kind,
      version,
      storagePath: ref.storagePath,
      sha256: ref.sha256,
      sizeBytes: ref.sizeBytes,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('immutable')) {
      return (
        (await deps.store.listArtifactsByRun(run.id, artifact.kind)).find(
          (item) => item.version === version && item.sha256 === hash,
        ) ?? null
      );
    }
    throw error;
  }
}

async function applyEffects(
  run: Run,
  effects: ReadonlyArray<{ kind: string; template?: string; statusKey?: string; job?: string }>,
  deps: DriveDeps,
): Promise<void> {
  for (const effect of effects) {
    if (effect.kind === 'jira.comment' && effect.template) {
      const body = redactSecrets(
        `${run.stateReason ?? effect.template}\n\n${commentMarker(run.id, effect.template)}`,
        deps.secretValues ?? [],
      );
      await upsertMarkedComment(deps.jira, deps.issue.key, run.id, effect.template, body);
    }
    if (effect.kind === 'jira.transition' && effect.statusKey) {
      const name = statusNameFor(effect.statusKey, deps.statuses);
      if (!name) continue;
      const result = await deps.jira.transition(deps.issue.key, name);
      if (!result.ok) {
        await upsertMarkedComment(
          deps.jira,
          deps.issue.key,
          run.id,
          `status-${effect.statusKey}`,
          redactSecrets(
            `${result.warning ?? 'status unavailable'}\n\n${commentMarker(run.id, `status-${effect.statusKey}`)}`,
            deps.secretValues ?? [],
          ),
        );
      }
    }
  }
}
