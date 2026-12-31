import { ActiveRunExistsError, DuplicateIssueError } from '../domain/errors.js';
import type { ProjectConfig } from '../config/schema.js';
import type { BudgetLimits } from '../domain/types.js';
import type { Logger } from '../ports/logger.js';
import type { FactoryStore } from '../ports/repository.js';
import { workBranch } from '../scm/branch.js';

export function budgetFromProject(project: ProjectConfig): BudgetLimits {
  return {
    maxCostUsd: project.limits.max_cost_usd_per_run,
    maxTokens: 500_000,
    maxStageWallMs: 600_000,
    maxAttempts: project.limits.max_stage_attempts,
  };
}

export async function ensureTriggeredRun(input: {
  store: FactoryStore;
  issueKey: string;
  eventId: string;
  project: ProjectConfig;
  logger?: Logger;
}): Promise<void> {
  const split = input.issueKey.lastIndexOf('-');
  const projectKey = split > 0 ? input.issueKey.slice(0, split) : '';
  const repo = input.project.repos[0];
  if (!projectKey || !repo) throw new Error(`cannot start ${input.issueKey}`);

  let issue = await input.store.findIssueByKey(input.issueKey);
  const issueExisted = Boolean(issue);
  if (!issue) {
    try {
      issue = await input.store.insertIssue({
        jiraKey: input.issueKey,
        jiraProject: projectKey,
        repo: repo.repo,
        baseBranch: repo.base_branch,
        workBranch: workBranch(input.issueKey),
      });
    } catch (error) {
      if (!(error instanceof DuplicateIssueError)) throw error;
      issue = await input.store.findIssueByKey(input.issueKey);
    }
  }
  if (!issue) throw new Error(`issue ${input.issueKey} was not stored`);
  if (!issue.repo || !issue.baseBranch || !issue.workBranch) {
    issue = await input.store.updateIssue(issue.id, {
      repo: issue.repo ?? repo.repo,
      baseBranch: issue.baseBranch ?? repo.base_branch,
      workBranch: issue.workBranch ?? workBranch(input.issueKey),
    });
  }
  input.logger?.info(
    {
      issueKey: input.issueKey,
      issueId: issue.id,
      repo: issue.repo,
      created: !issueExisted,
    },
    issueExisted ? 'issue loaded' : 'issue stored',
  );

  const active = await input.store.findActiveRunByIssue(issue.id);
  if (active) {
    input.logger?.info(
      { issueKey: input.issueKey, runId: active.id, stage: active.state },
      'run already active',
    );
    return;
  }
  try {
    const run = await input.store.insertRun({
      issueId: issue.id,
      type: 'initial',
      budgetLimits: budgetFromProject(input.project),
      triggerEventId: input.eventId,
    });
    input.logger?.info(
      { issueKey: input.issueKey, runId: run.id, eventId: input.eventId },
      'run created',
    );
  } catch (error) {
    if (!(error instanceof ActiveRunExistsError)) throw error;
    input.logger?.info({ issueKey: input.issueKey }, 'run already active');
  }
}
