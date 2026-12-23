import { describe, expect, it } from 'vitest';
import { transition } from './transition.js';
import { applyFollowUp } from './follow-up.js';
import { MemoryFactoryStore, sampleBudget } from '../../../adapters/src/fakes/memory-store.js';

describe('follow-ups', () => {
  it('delays an in-progress change, rewrites an open pull request, and opens a new run after merge', async () => {
    const store = new MemoryFactoryStore();
    const issue = await store.insertIssue({
      jiraKey: 'PROJ-9',
      jiraProject: 'PROJ',
      repo: 'org/backend',
      baseBranch: 'main',
    });
    let run = await store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
    });
    run = (await transition(run, { type: 'start', actor: 'system' }, store)).run;
    const delayed = await applyFollowUp({
      store,
      issue,
      run,
      kind: 'change_request',
      comment: 'change the copy',
      budget: sampleBudget,
    });
    expect(delayed.action).toBe('delayed');
    run = (await store.findRunById(run.id)) ?? run;
    for (const event of [
      'input_sufficient',
      'spec_ready',
      'spec_approved',
      'build_done',
      'tests_passed',
      'ci_passed',
      'pr_opened',
    ] as const) {
      run = (await transition(run, { type: event, actor: 'system' }, store)).run;
    }
    expect(run.state).toBe('AWAITING_MERGE');
    const conflict = await applyFollowUp({
      store,
      issue,
      run,
      kind: 'change_request',
      comment: 'this contradicts REQ-001',
      budget: sampleBudget,
    });
    expect(conflict.run?.state).toBe('SPEC_RUNNING');
    const mergedIssue = await store.insertIssue({ jiraKey: 'PROJ-10', jiraProject: 'PROJ' });
    let merged = await store.insertRun({
      issueId: mergedIssue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      state: 'AWAITING_MERGE',
    });
    merged = (await transition(merged, { type: 'merged', actor: 'github' }, store)).run;
    const again = await applyFollowUp({
      store,
      issue: { ...mergedIssue, status: 'merged' },
      run: merged,
      kind: 'change_request',
      comment: 'follow up',
      budget: sampleBudget,
    });
    expect(again.action).toBe('created');
    expect(again.run?.parentRunId).toBe(merged.id);
    const closed = await applyFollowUp({
      store,
      issue: { ...issue, status: 'closed' },
      run,
      kind: 'change_request',
      comment: 'nope',
      budget: sampleBudget,
    });
    expect(closed.action).toBe('ignored');
  });
});
