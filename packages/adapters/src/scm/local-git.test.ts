import { mkdtemp, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { LocalGitScm } from './local-git.js';

const exec = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<void> {
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd,
  });
}

describe('local git scm', () => {
  it('creates one branch, one commit, and one pull request for the same head', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'factory-git-'));
    const bare = path.join(root, 'remote.git');
    const work = path.join(root, 'work');
    await exec('git', ['init', '--bare', '-b', 'main', bare]);
    await exec('git', ['init', '-b', 'main', work]);
    await git(work, ['commit', '--allow-empty', '-m', 'init']);
    await git(work, ['remote', 'add', 'origin', bare]);
    await git(work, ['push', 'origin', 'main']);
    const scm = new LocalGitScm(work, 'origin');
    const first = await scm.ensureWorkBranch({
      repo: 'org/backend',
      baseBranch: 'main',
      branch: 'factory/PROJ-1',
    });
    const second = await scm.ensureWorkBranch({
      repo: 'org/backend',
      baseBranch: 'main',
      branch: 'factory/PROJ-1',
    });
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    await writeFile(path.join(work, 'README.md'), 'hello\n');
    const sha = await scm.commitAll({
      message: 'PROJ-1: add readme (factory run abcdef12)',
      authorName: 'Factory Bot',
      authorEmail: 'bot@example.com',
    });
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(
      await scm.commitAll({
        message: 'again',
        authorName: 'Factory Bot',
        authorEmail: 'bot@example.com',
      }),
    ).toBeNull();
    await scm.push({ branch: 'factory/PROJ-1' });
    const pr = await scm.openOrUpdatePullRequest({
      repo: 'org/backend',
      branch: 'factory/PROJ-1',
      baseBranch: 'main',
      title: 'PROJ-1',
      body: 'body',
    });
    const again = await scm.openOrUpdatePullRequest({
      repo: 'org/backend',
      branch: 'factory/PROJ-1',
      baseBranch: 'main',
      title: 'PROJ-1',
      body: 'body 2',
    });
    expect(pr.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.number).toBe(pr.number);
    await expect(scm.push({ branch: 'main' })).rejects.toThrow(/protected/);
  });
});
