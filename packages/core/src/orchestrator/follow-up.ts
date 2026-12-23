import { isTerminal } from '../domain/states.js';
import type { Issue, Run } from '../domain/types.js';
import type { FactoryStore } from '../ports/repository.js';
import { transition } from './transition.js';
import { workBranch } from '../scm/branch.js';

export async function applyFollowUp(input: {
  store: FactoryStore;
  issue: Issue;
  run: Run | null;
  kind: 'change_request' | 'merged' | 'pr_closed' | 'cancel';
  comment: string;
  budget: Run['budgetLimits'];
}): Promise<{ action: 'delayed' | 'ignored' | 'transitioned' | 'created'; run: Run | null }> {
  if (input.issue.status === 'closed' || input.issue.status === 'abandoned') {
    return { action: 'ignored', run: input.run };
  }
  if (
    input.run &&
    !isTerminal(input.run.state) &&
    input.run.state !== 'AWAITING_MERGE' &&
    input.run.state !== 'AWAITING_SPEC_APPROVAL' &&
    input.run.state !== 'NEEDS_INFO' &&
    input.run.state !== 'NEEDS_HUMAN' &&
    input.run.state !== 'STALE'
  ) {
    return { action: 'delayed', run: input.run };
  }
  if (input.kind === 'merged' && input.run) {
    const moved = await transition(
      input.run,
      { type: 'merged', actor: 'github', reason: 'pull request merged' },
      input.store,
    );
    return { action: 'transitioned', run: moved.run };
  }
  if (input.kind === 'pr_closed' && input.run) {
    const moved = await transition(input.run, { type: 'pr_closed', actor: 'github' }, input.store);
    return { action: 'transitioned', run: moved.run };
  }
  if (input.kind === 'cancel' && input.run && !isTerminal(input.run.state)) {
    await input.store.requestCancel(input.run.id);
    return { action: 'transitioned', run: input.run };
  }
  if (input.kind === 'change_request' && input.run?.state === 'AWAITING_MERGE') {
    const contradicts = /contradict/i.test(input.comment);
    const moved = await transition(
      input.run,
      {
        type: contradicts ? 'change_conflicts' : 'change_requested',
        actor: 'jira:human',
        reason: input.comment,
      },
      input.store,
    );
    return { action: 'transitioned', run: moved.run };
  }
  if (input.kind === 'change_request' && input.run && isTerminal(input.run.state)) {
    const created = await input.store.insertRun({
      issueId: input.issue.id,
      parentRunId: input.run.id,
      type: 'change',
      budgetLimits: input.budget,
    });
    await input.store.updateIssue(input.issue.id, {
      workBranch: workBranch(input.issue.jiraKey, created.id),
    });
    return { action: 'created', run: created };
  }
  return { action: 'ignored', run: input.run };
}
