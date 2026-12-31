import { execFile } from 'node:child_process';
import { access, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { assertPushable, type DiffStat, type PullRequestRef, type ScmPort } from '@factory/core';

const exec = promisify(execFile);

export function gitAuthEnv(token: string): NodeJS.ProcessEnv {
  if (!token) return { GIT_TERMINAL_PROMPT: '0' };
  const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
  return {
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
  };
}

function isAuthFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /authentication failed|invalid credentials|could not read Username|permission .* denied|returned error: 403/i.test(
    message,
  );
}

function isReadRemote(args: string[]): boolean {
  return args[0] === 'clone' || args[0] === 'fetch' || args[0] === 'ls-remote';
}

function canRetryWithoutToken(args: string[]): boolean {
  return isReadRemote(args) || args[0] === 'push';
}

async function runGit(cwd: string, args: string[], token: string): Promise<string> {
  const result = await exec('git', args, {
    cwd,
    env: {
      ...process.env,
      ...gitAuthEnv(token),
    },
  });
  return result.stdout;
}

async function git(cwd: string, args: string[], token = ''): Promise<string> {
  try {
    return await runGit(cwd, args, token);
  } catch (error) {
    if (token && canRetryWithoutToken(args) && isAuthFailure(error)) {
      return runGit(cwd, args, '');
    }
    throw error;
  }
}

export class LocalGitScm implements ScmPort {
  private readonly pulls = new Map<string, PullRequestRef>();

  constructor(
    private readonly cwd: string,
    private readonly remote: string,
    private readonly token = '',
  ) {}

  async ensureCheckout(input: { baseBranch: string }): Promise<void> {
    await mkdir(path.dirname(this.cwd), { recursive: true });
    try {
      await access(path.join(this.cwd, '.git'));
    } catch {
      await rm(this.cwd, { recursive: true, force: true });
      await git(
        path.dirname(this.cwd),
        ['clone', '--branch', input.baseBranch, '--single-branch', this.remote, this.cwd],
        this.token,
      );
    }
  }

  async ensureWorkBranch(input: {
    repo: string;
    baseBranch: string;
    branch: string;
  }): Promise<{ created: boolean }> {
    assertPushable(input.branch, input.baseBranch, [input.baseBranch]);
    await this.ensureCheckout({ baseBranch: input.baseBranch });
    await git(this.cwd, ['fetch', this.remote, input.baseBranch], this.token);
    const heads = await git(this.cwd, ['branch', '--list', input.branch], this.token);
    if (heads.includes(input.branch)) {
      await git(this.cwd, ['checkout', input.branch], this.token);
      return { created: false };
    }
    await git(this.cwd, ['checkout', '-b', input.branch, `FETCH_HEAD`], this.token);
    return { created: true };
  }

  async commitAll(input: {
    message: string;
    authorName: string;
    authorEmail: string;
  }): Promise<string | null> {
    await git(this.cwd, ['add', '-A'], this.token);
    const dirty = await git(this.cwd, ['status', '--porcelain'], this.token);
    if (dirty.trim().length === 0) return null;
    await git(
      this.cwd,
      [
        '-c',
        `user.name=${input.authorName}`,
        '-c',
        `user.email=${input.authorEmail}`,
        'commit',
        '-m',
        input.message,
      ],
      this.token,
    );
    return (await git(this.cwd, ['rev-parse', 'HEAD'], this.token)).trim();
  }

  async integrateBase(input: { baseBranch: string }): Promise<{ conflicts: string[] }> {
    await git(this.cwd, ['fetch', this.remote, input.baseBranch], this.token);
    try {
      await git(this.cwd, ['merge', '--no-edit', 'FETCH_HEAD'], this.token);
      return { conflicts: [] };
    } catch {
      const unmerged = await git(this.cwd, ['diff', '--name-only', '--diff-filter=U'], this.token);
      await git(this.cwd, ['merge', '--abort'], this.token).catch(() => undefined);
      return {
        conflicts: unmerged
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      };
    }
  }

  async diffStat(input: { baseBranch: string }): Promise<DiffStat> {
    await git(this.cwd, ['fetch', this.remote, input.baseBranch], this.token);
    const numstat = await git(this.cwd, ['diff', '--numstat', 'FETCH_HEAD...HEAD'], this.token);
    const patch = await git(this.cwd, ['diff', 'FETCH_HEAD...HEAD'], this.token);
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
      return (await git(this.cwd, ['rev-parse', 'HEAD'], this.token)).trim();
    } catch {
      return null;
    }
  }

  async push(input: { branch: string }): Promise<void> {
    assertPushable(input.branch, 'main', ['main', 'master']);
    const remote = await git(
      this.cwd,
      ['ls-remote', '--heads', this.remote, input.branch],
      this.token,
    );
    if (remote.trim().length > 0) {
      await git(
        this.cwd,
        ['push', '--force-with-lease', this.remote, `${input.branch}:${input.branch}`],
        this.token,
      );
      return;
    }
    await git(this.cwd, ['push', this.remote, `${input.branch}:${input.branch}`], this.token);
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
