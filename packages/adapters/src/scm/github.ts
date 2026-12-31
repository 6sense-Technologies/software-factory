import { createSign } from 'node:crypto';
import { Octokit } from '@octokit/rest';
import type { PullRequestRef, ScmPort } from '@factory/core';
import { LocalGitScm } from './local-git.js';

export function createGithub(auth: string, fetchImpl: typeof fetch = fetch): Octokit {
  return new Octokit({ auth, request: { fetch: fetchImpl } });
}

export async function openOrUpdateGithubPullRequest(
  octokit: Octokit,
  input: { repo: string; branch: string; baseBranch: string; title: string; body: string },
): Promise<PullRequestRef> {
  const [owner, name] = input.repo.split('/');
  if (!owner || !name) throw new Error(`invalid repo ${input.repo}`);
  const existing = await octokit.rest.pulls.list({
    owner,
    repo: name,
    head: `${owner}:${input.branch}`,
    state: 'open',
  });
  const current = existing.data[0];
  if (current) {
    try {
      await octokit.rest.pulls.update({
        owner,
        repo: name,
        pull_number: current.number,
        title: input.title,
        body: input.body,
      });
    } catch (error) {
      const status =
        typeof error === 'object' && error && 'status' in error ? Number(error.status) : 0;
      if (status !== 403) throw error;
    }
    return { url: current.html_url, number: current.number, created: false, state: 'open' };
  }
  const created = await octokit.rest.pulls.create({
    owner,
    repo: name,
    head: input.branch,
    base: input.baseBranch,
    title: input.title,
    body: input.body,
  });
  return { url: created.data.html_url, number: created.data.number, created: true, state: 'open' };
}

export function githubAppJwt(appId: string, privateKey: string, now = Date.now()): string {
  const issued = Math.floor(now / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ iat: issued - 60, exp: issued + 540, iss: appId }),
  ).toString('base64url');
  const data = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(data);
  return `${data}.${signer.sign(privateKey).toString('base64url')}`;
}

export async function githubInstallationToken(input: {
  appId: string;
  privateKey: string;
  installationId: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const response = await fetchImpl(
    `https://api.github.com/app/installations/${input.installationId}/access_tokens`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${githubAppJwt(input.appId, input.privateKey)}`,
        accept: 'application/vnd.github+json',
      },
    },
  );
  if (!response.ok) throw new Error(`github app token failed: ${response.status}`);
  const body = (await response.json()) as { token?: string };
  if (!body.token) throw new Error('github app token response had no token');
  return body.token;
}

export class GithubScm implements ScmPort {
  constructor(
    private readonly git: LocalGitScm,
    private readonly octokit: Octokit,
  ) {}

  ensureCheckout(input: Parameters<ScmPort['ensureCheckout']>[0]) {
    return this.git.ensureCheckout(input);
  }

  ensureWorkBranch(input: Parameters<ScmPort['ensureWorkBranch']>[0]) {
    return this.git.ensureWorkBranch(input);
  }

  commitAll(input: Parameters<ScmPort['commitAll']>[0]) {
    return this.git.commitAll(input);
  }

  integrateBase(input: Parameters<ScmPort['integrateBase']>[0]) {
    return this.git.integrateBase(input);
  }

  diffStat(input: Parameters<ScmPort['diffStat']>[0]) {
    return this.git.diffStat(input);
  }

  head() {
    return this.git.head();
  }

  push(input: Parameters<ScmPort['push']>[0]) {
    return this.git.push(input);
  }

  openOrUpdatePullRequest(input: Parameters<ScmPort['openOrUpdatePullRequest']>[0]) {
    return openOrUpdateGithubPullRequest(this.octokit, input);
  }
}
