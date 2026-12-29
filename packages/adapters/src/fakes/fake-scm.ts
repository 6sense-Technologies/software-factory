import type { DiffStat, PullRequestRef, ScmPort } from '@factory/core';

export class FakeScm implements ScmPort {
  branch: string | null = null;
  commits: string[] = [];
  pushed = false;
  conflicts: string[] = [];
  diff: DiffStat = { files: [], patch: '' };
  pr: PullRequestRef | null = null;
  body = '';
  headSha: string | null = null;
  refusedBranch: string | null = null;

  async ensureCheckout(): Promise<void> {}

  async ensureWorkBranch(input: {
    repo: string;
    baseBranch: string;
    branch: string;
  }): Promise<{ created: boolean }> {
    if (input.branch === input.baseBranch || this.refusedBranch === input.branch) {
      throw new Error(`refusing protected branch ${input.branch}`);
    }
    const created = this.branch !== input.branch;
    this.branch = input.branch;
    return { created };
  }

  async commitAll(input: { message: string }): Promise<string | null> {
    if (this.diff.files.length === 0 && this.commits.length > 0) return null;
    const sha = `sha-${this.commits.length + 1}`;
    this.commits.push(`${sha} ${input.message}`);
    return sha;
  }

  async integrateBase(): Promise<{ conflicts: string[] }> {
    return { conflicts: [...this.conflicts] };
  }

  async diffStat(): Promise<DiffStat> {
    return structuredClone(this.diff);
  }

  async head(): Promise<string | null> {
    const latest = this.commits.at(-1);
    if (!latest) return this.headSha;
    return latest.split(' ')[0] ?? this.headSha;
  }

  async push(): Promise<void> {
    this.pushed = true;
  }

  async openOrUpdatePullRequest(input: {
    repo: string;
    branch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<PullRequestRef> {
    this.body = input.body;
    if (this.pr && this.pr.state === 'open') {
      this.pr = { ...this.pr, created: false };
      return { ...this.pr };
    }
    this.pr = {
      url: `https://github.com/${input.repo}/pull/7`,
      number: 7,
      created: true,
      state: 'open',
    };
    return { ...this.pr };
  }
}
