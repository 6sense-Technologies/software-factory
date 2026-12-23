import { describe, expect, it } from 'vitest';
import { budgetLimitsSchema } from './types.js';
import { isRunningState, isTerminal, isWaitState, runStateSchema } from './states.js';

describe('run states', () => {
  it('treats done, closed, cancelled, and failed as terminal', () => {
    expect(isTerminal('DONE')).toBe(true);
    expect(isTerminal('CLOSED')).toBe(true);
    expect(isTerminal('CANCELLED')).toBe(true);
    expect(isTerminal('FAILED')).toBe(true);
    expect(isTerminal('STALE')).toBe(false);
    expect(isTerminal('NEEDS_HUMAN')).toBe(false);
    expect(isWaitState('STALE')).toBe(true);
    expect(isRunningState('BUILD_RUNNING')).toBe(true);
    expect(isRunningState('AWAITING_MERGE')).toBe(false);
  });

  it('rejects unknown states', () => {
    expect(runStateSchema.safeParse('SHIPPED').success).toBe(false);
  });

  it('rejects a non-positive budget', () => {
    expect(
      budgetLimitsSchema.safeParse({
        maxCostUsd: 0,
        maxTokens: 10,
        maxStageWallMs: 10,
        maxAttempts: 3,
      }).success,
    ).toBe(false);
  });
});
