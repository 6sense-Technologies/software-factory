import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertPushable, type DiffStat, type PullRequestRef, type ScmPort } from '@factory/core';

const exec = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await exec('git', args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return result.stdout;
}

export class LocalGitScm implements ScmPort {
  private readonly pulls = new Map<string, PullRequestRef>();

  constructor(
    private readonly cwd: string,
    private readonly remote: string,
  ) {}

  async ensureWorkBranch(input: {
    repo: string;
    baseBranch: string;
    branch: string;
  }): Promise<{ created: boolean }> {
    assertPushable(input.branch, input.baseBranch, [input.baseBranch]);
    await git(this.cwd, ['fetch', this.remote, input.baseBranch]);
    const heads = await git(this.cwd, ['branch', '--list', input.branch]);
    if (heads.includes(input.branch)) {
      await git(this.cwd, ['checkout', input.branch]);
      return { created: false };
    }
    await git(this.cwd, ['checkout', '-b', input.branch, `FETCH_HEAD`]);
    return { created: true };
  }

  async commitAll(input: {
    message: string;
    authorName: string;
    authorEmail: string;
  }): Promise<string | null> {
    await git(this.cwd, ['add', '-A']);
    const dirty = await git(this.cwd, ['status', '--porcelain']);
    if (dirty.trim().length === 0) return null;
    await git(this.cwd, [
      '-c',
      `user.name=${input.authorName}`,
      '-c',
      `user.email=${input.authorEmail}`,
      'commit',
      '-m',
      input.message,
    ]);
    return (await git(this.cwd, ['rev-parse', 'HEAD'])).trim();
  }

  async integrateBase(input: { baseBranch: string }): Promise<{ conflicts: string[] }> {
    await git(this.cwd, ['fetch', this.remote, input.baseBranch]);
    try {
      await git(this.cwd, ['merge', '--no-edit', 'FETCH_HEAD']);
      return { conflicts: [] };
    } catch {
      const unmerged = await git(this.cwd, ['diff', '--name-only', '--diff-filter=U']);
      await git(this.cwd, ['merge', '--abort']).catch(() => undefined);
      return {
        conflicts: unmerged
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      };
    }
  }

  async diffStat(input: { baseBranch: string }): Promise<DiffStat> {
    await git(this.cwd, ['fetch', this.remote, input.baseBranch]);
    const numstat = await git(this.cwd, ['diff', '--numstat', 'FETCH_HEAD...HEAD']);
    const patch = await git(this.cwd, ['diff', 'FETCH_HEAD...HEAD']);
    const files = numstat
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [add, del, path] = line.split('\t');
        const binary = add === '-' || del === '-';
        return {
          path: path ?? '',
          additions: binary ? 0 : Number(add ?? 0),
          deletions: binary ? 0 : Number(del ?? 0),
          binary,
          sizeBytes: binary ? 1_000_000 : (path ?? '').length,
        };
      });
    return { files, patch };
  }

  async head(): Promise<string | null> {
    try {
      return (await git(this.cwd, ['rev-parse', 'HEAD'])).trim();
    } catch {
      return null;
    }
  }

  async push(input: { branch: string }): Promise<void> {
    assertPushable(input.branch, 'main', ['main', 'master']);
    const remote = await git(this.cwd, ['ls-remote', '--heads', this.remote, input.branch]);
    if (remote.trim().length > 0) {
      await git(this.cwd, [
        'push',
        '--force-with-lease',
        this.remote,
        `${input.branch}:${input.branch}`,
      ]);
      return;
    }
    await git(this.cwd, ['push', this.remote, `${input.branch}:${input.branch}`]);
  }

  async openOrUpdatePullRequest(input: {
    repo: string;
    branch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<PullRequestRef> {
    const existing = this.pulls.get(input.branch);
    if (existing && existing.state === 'open') {
      const updated = { ...existing, created: false };
      this.pulls.set(input.branch, updated);
      return { ...updated };
    }
    const created: PullRequestRef = {
      url: `https://example.test/${input.repo}/pull/${this.pulls.size + 1}`,
      number: this.pulls.size + 1,
      created: true,
      state: 'open',
    };
    this.pulls.set(input.branch, created);
    return { ...created };
  }
}
