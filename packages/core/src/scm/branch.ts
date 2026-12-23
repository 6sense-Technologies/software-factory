import { FactoryError } from '../domain/errors.js';

export function workBranch(jiraKey: string, afterMergeRunId?: string): string {
  if (afterMergeRunId) return `factory/${jiraKey}-${afterMergeRunId.slice(0, 8)}`;
  return `factory/${jiraKey}`;
}

export function assertPushable(
  branch: string,
  baseBranch: string,
  protectedBranches: readonly string[],
): void {
  if (
    branch === baseBranch ||
    protectedBranches.includes(branch) ||
    !branch.startsWith('factory/')
  ) {
    throw new FactoryError(`refusing to push protected branch ${branch}`);
  }
}
