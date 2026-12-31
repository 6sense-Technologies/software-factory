import { meterLlm } from '../agent/meter.js';
import { specWasApproved } from '../context/approval.js';
import { orderByPosition } from '../context/events.js';
import { sha256 } from '../context/hash.js';
import { openStage } from '../context/open.js';
import { isTerminal, isWaitState, type RunState } from '../domain/states.js';
import type { Artifact, Run } from '../domain/types.js';
import type { FactoryStore } from '../ports/repository.js';
import { commentMarker, upsertMarkedComment, type JiraPort } from '../ports/jira.js';
import { stageFor, type PipelinePorts, type SavedArtifact } from '../stages/pipeline.js';
import { prepareSandbox } from '../sandbox/prepare.js';
import { workBranch } from '../scm/branch.js';
import { applyOpenQuestionAnswers, extractOpenQuestions } from '../validation/spec.js';
import { transition, type TransitionEvent } from './transition.js';
import { redactSecrets } from '../security/secrets.js';
import { statusNameFor, type StatusMap } from './status.js';

export interface DriveDeps extends PipelinePorts {
  store: FactoryStore;
  jira: JiraPort;
  statuses: StatusMap;
  secretValues?: readonly string[];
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
  let currentStage = run.state;
  const metered: DriveDeps = {
    ...deps,
    llm: meterLlm(deps.llm, {
      store: deps.store,
      prices: deps.prices,
      runId: run.id,
      stage: () => currentStage,
    }),
  };
  try {
    if (run.state === 'RECEIVED') {
      const started = await transition(run, { type: 'start', actor: 'system' }, deps.store);
      run = started.run;
      currentStage = run.state;
    }
    while (!isWaitState(run.state) && !isTerminal(run.state)) {
      const latest = await deps.store.findRunById(run.id);
      if (!latest) throw new Error(`run ${run.id} disappeared`);
      run = latest;
      currentStage = run.state;
      run = await driveStage(run, metered, (stage) => {
        currentStage = stage;
      });
    }
    return run;
  } catch (error) {
    deps.logger.error(
      {
        runId: run.id,
        issueKey: deps.issue.key,
        stage: run.state,
        err: error instanceof Error ? error.message : 'stage failed',
      },
      'stage failed',
    );
    throw error;
  }
}

async function driveStage(
  run: Run,
  deps: DriveDeps,
  setStage: (stage: RunState) => void,
): Promise<Run> {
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
  if (run.state === 'BUILD_RUNNING') {
    run = await settleApprovedSpec(run, deps);
    if (run.state !== 'BUILD_RUNNING') return run;
    setStage(run.state);
  }
  const needsSandbox =
    run.state === 'BUILD_RUNNING' || run.state === 'TEST_RUNNING' || run.state === 'CI_RUNNING';
  const repo = deps.project.repos[0];
  if (needsSandbox) {
    await deps.scm.ensureCheckout({ baseBranch: repo?.base_branch ?? 'main' });
    await deps.scm.ensureWorkBranch({
      repo: repo?.repo ?? '',
      baseBranch: repo?.base_branch ?? 'main',
      branch: workBranch(deps.issue.key),
    });
  }
  const opened = await openStage(run, {
    store: deps.store,
    artifacts: deps.artifacts,
    project: deps.project,
    issueKey: deps.issue.key,
    scm: deps.scm,
    modelStrong: deps.modelStrong,
    modelCheap: deps.modelCheap,
  });
  let sandboxStarted = false;
  let outcome;
  deps.logger.info({ runId: run.id, issueKey: deps.issue.key, stage: run.state }, 'stage started');
  try {
    if (needsSandbox && !opened.block) {
      await deps.sandbox.start({
        image: repo?.sandbox_image ?? 'factory-sandbox:node22',
        repoUrl: `https://github.com/${repo?.repo ?? 'org/repo'}.git`,
        ref: repo?.base_branch ?? 'main',
        limits: { cpus: 1, memoryMb: 1024, pids: 256, diskMb: 1536 },
        ...(deps.workspaceDir ? { syncDir: deps.workspaceDir } : {}),
        network: run.state === 'TEST_RUNNING' ? 'none' : 'allowlist',
        labels: { runId: run.id, stage: run.state, createdAt: new Date().toISOString() },
      });
      sandboxStarted = true;
      if (run.state === 'BUILD_RUNNING' || run.state === 'CI_RUNNING') {
        const commands = [repo?.test_command, repo?.lint_command, repo?.typecheck_command].filter(
          (command): command is string => Boolean(command),
        );
        await prepareSandbox(deps.sandbox, commands);
      }
    }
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
    if (sandboxStarted) await deps.sandbox.destroy();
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
  deps.logger.info(
    {
      runId: moved.run.id,
      issueKey: deps.issue.key,
      stage: moved.run.state,
      event: event.type,
      reason: event.reason,
    },
    'stage finished',
  );
  if (event.type === 'pr_opened' && event.reason) {
    const prNumber = Number(/\/pull\/(\d+)/.exec(event.reason)?.[1] ?? '');
    await deps.store.updateIssue(run.issueId, {
      prUrl: event.reason,
      ...(Number.isFinite(prNumber) && prNumber > 0 ? { prNumber } : {}),
    });
  }
  setStage(moved.run.state);
  return moved.run;
}

async function settleApprovedSpec(run: Run, deps: DriveDeps): Promise<Run> {
  const events = orderByPosition(await deps.store.listEvents(run.id));
  if (!specWasApproved(events)) return run;
  const specs = await deps.store.listArtifactsByRun(run.id, 'spec');
  const latest = [...specs].sort((a, b) => a.version - b.version).at(-1);
  if (!latest) return run;
  let markdown = (await deps.artifacts.get(latest.storagePath)).toString('utf8');
  const answered = events.some(
    (event, index) =>
      event.kind === 'info_provided' &&
      events.slice(0, index).some((prior) => prior.kind === 'spec_approved'),
  );
  if (answered && extractOpenQuestions(markdown).length > 0) {
    const answers = deps.issue.comments
      .map((comment) => comment.body.trim())
      .filter((body) => body.length > 0 && !body.includes('[factory:run='))
      .join('\n\n');
    if (answers.length > 0) {
      markdown = applyOpenQuestionAnswers(markdown, answers);
      const saved = await persistArtifact(
        run,
        { kind: 'spec', version: latest.version + 1, ext: 'md', content: markdown },
        deps,
      );
      if (saved) await deps.store.updateIssue(run.issueId, { currentSpecVersion: saved.version });
    }
  }
  const questions = extractOpenQuestions(markdown);
  if (questions.length === 0) return run;
  const moved = await transition(
    run,
    { type: 'questions_open', actor: 'system', reason: questions.join(' ') },
    deps.store,
  );
  await applyEffects(moved.run, moved.sideEffects, deps);
  return moved.run;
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

export async function applyRunEffects(
  run: Run,
  effects: ReadonlyArray<{ kind: string; template?: string; statusKey?: string; job?: string }>,
  deps: DriveDeps,
): Promise<void> {
  await applyEffects(run, effects, deps);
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
