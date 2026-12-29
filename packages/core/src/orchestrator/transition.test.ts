import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { IllegalTransitionError } from '../domain/errors.js';
import { RUN_STATES, type RunState } from '../domain/states.js';
import type { Run, TransitionWrite } from '../domain/types.js';
import { renderStateMachine } from './render.js';
import { RUN_EVENTS, TRANSITIONS, findEdge, type RunEventName } from './table.js';
import { planTransition, transition, type TransitionStore } from './transition.js';

function makeRun(state: RunState): Run {
  return {
    id: 'run-1',
    issueId: 'issue-1',
    parentRunId: null,
    type: 'initial',
    state,
    stateReason: null,
    attemptCounts: {},
    budgetLimits: { maxCostUsd: 5, maxTokens: 100, maxStageWallMs: 1_000, maxAttempts: 3 },
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    startedAt: new Date(0),
    finishedAt: null,
    lockedBy: null,
    lockExpiresAt: null,
    cancelRequested: false,
    triggerEventId: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

const required: Array<[RunState, RunEventName, RunState]> = [
  ['RECEIVED', 'start', 'INPUT_CHECK'],
  ['INPUT_CHECK', 'input_sufficient', 'SPEC_RUNNING'],
  ['INPUT_CHECK', 'input_insufficient', 'NEEDS_INFO'],
  ['INPUT_CHECK', 'high_risk', 'NEEDS_HUMAN'],
  ['NEEDS_INFO', 'info_provided', 'INPUT_CHECK'],
  ['SPEC_RUNNING', 'spec_ready', 'AWAITING_SPEC_APPROVAL'],
  ['BUILD_RUNNING', 'questions_open', 'NEEDS_INFO'],
  ['AWAITING_SPEC_APPROVAL', 'spec_approved', 'BUILD_RUNNING'],
  ['AWAITING_SPEC_APPROVAL', 'spec_rejected', 'SPEC_RUNNING'],
  ['BUILD_RUNNING', 'build_done', 'TEST_RUNNING'],
  ['BUILD_RUNNING', 'approval_invalidated', 'AWAITING_SPEC_APPROVAL'],
  ['TEST_RUNNING', 'tests_passed', 'CI_RUNNING'],
  ['TEST_RUNNING', 'tests_failed', 'BUILD_RUNNING'],
  ['TEST_RUNNING', 'spec_issue', 'AWAITING_SPEC_APPROVAL'],
  ['TEST_RUNNING', 'retries_exhausted', 'NEEDS_HUMAN'],
  ['CI_RUNNING', 'ci_passed', 'PR_OPENING'],
  ['CI_RUNNING', 'ci_failed', 'BUILD_RUNNING'],
  ['CI_RUNNING', 'retries_exhausted', 'NEEDS_HUMAN'],
  ['PR_OPENING', 'pr_opened', 'AWAITING_MERGE'],
  ['AWAITING_MERGE', 'merged', 'DONE'],
  ['AWAITING_MERGE', 'change_requested', 'BUILD_RUNNING'],
  ['AWAITING_MERGE', 'change_conflicts', 'SPEC_RUNNING'],
  ['AWAITING_MERGE', 'pr_closed', 'CLOSED'],
  ['AWAITING_SPEC_APPROVAL', 'mark_stale', 'STALE'],
  ['AWAITING_MERGE', 'mark_stale', 'STALE'],
];

describe('transition table', () => {
  it('has no duplicate from/event pairs', () => {
    const keys = TRANSITIONS.map((edge) => `${edge.from}:${edge.event}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('covers the pipeline required by the spec', () => {
    for (const [from, event, to] of required) {
      const planned = planTransition(makeRun(from), {
        type: event,
        actor: 'system',
        ...(from === 'NEEDS_INFO' ? { target: to } : {}),
      });
      expect(planned.to, `${from} + ${event}`).toBe(to);
    }
  });

  it.each(RUN_STATES.flatMap((state) => RUN_EVENTS.map((event) => ({ state, event }))))(
    '$state + $event',
    ({ state, event }) => {
      const edge = findEdge(state, event);
      const run = makeRun(state);
      if (!edge) {
        expect(() => planTransition(run, { type: event, actor: 'system' })).toThrow(
          IllegalTransitionError,
        );
        return;
      }
      const target = edge.to === 'TARGET' ? edge.targets?.[0] : undefined;
      const planned = planTransition(run, {
        type: event,
        actor: 'jira:acct',
        target,
        reason: 'because',
      });
      if (edge.to === 'SAME') expect(planned.to).toBe(state);
      else if (edge.to === 'TARGET') expect(planned.to).toBe(target);
      else expect(planned.to).toBe(edge.to);
      expect(planned.sideEffects).toEqual(edge.sideEffects);
      expect(planned.stateReason).toBe('because');
    },
  );

  it('rejects a retry target outside the allowlist', () => {
    expect(() =>
      planTransition(makeRun('NEEDS_HUMAN'), { type: 'retry', actor: 'system', target: 'DONE' }),
    ).toThrow(IllegalTransitionError);
    expect(() =>
      planTransition(makeRun('NEEDS_HUMAN'), { type: 'retry', actor: 'system' }),
    ).toThrow(IllegalTransitionError);
  });

  it('rejects an empty actor before any write', async () => {
    let writes = 0;
    const store: TransitionStore = {
      async commitTransition() {
        writes += 1;
        throw new Error('should not write');
      },
    };
    await expect(
      transition(makeRun('RECEIVED'), { type: 'start', actor: '  ' }, store),
    ).rejects.toThrow(/actor/);
    expect(writes).toBe(0);
  });

  it('writes the state and event only after the plan is legal, and returns side effects', async () => {
    const writes: TransitionWrite[] = [];
    const store: TransitionStore = {
      async commitTransition(input) {
        writes.push(input);
        return {
          ...makeRun(input.toState),
          id: input.runId,
          stateReason: input.stateReason ?? null,
        };
      },
    };
    const result = await transition(
      makeRun('INPUT_CHECK'),
      { type: 'input_insufficient', actor: 'system', reason: 'no acceptance criteria' },
      store,
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      fromState: 'INPUT_CHECK',
      toState: 'NEEDS_INFO',
      kind: 'input_insufficient',
      actor: 'system',
    });
    expect(result.run.state).toBe('NEEDS_INFO');
    expect(result.sideEffects).toEqual([{ kind: 'jira.comment', template: 'needs_info' }]);
  });

  it('does not emit side effects when the commit fails', async () => {
    const store: TransitionStore = {
      async commitTransition() {
        throw new Error('db down');
      },
    };
    await expect(
      transition(makeRun('RECEIVED'), { type: 'start', actor: 'system' }, store),
    ).rejects.toThrow(/db down/);
  });

  it('matches the generated state machine document', () => {
    const path = fileURLToPath(new URL('../../../../docs/state-machine.md', import.meta.url));
    expect(readFileSync(path, 'utf8')).toBe(renderStateMachine());
  });
});
