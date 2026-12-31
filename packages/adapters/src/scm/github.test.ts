import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createGithub, githubInstallationToken, openOrUpdateGithubPullRequest } from './github.js';

describe('github pull requests', () => {
  it('creates a pull request and then updates the same head branch', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      const list = url.includes('/pulls?');
      const method = init?.method ?? 'GET';
      if (list && calls.filter((call) => call.startsWith('GET')).length === 1) {
        return Response.json([]);
      }
      if (method === 'POST') {
        return Response.json({
          number: 7,
          html_url: 'https://github.com/org/backend/pull/7',
          state: 'open',
        });
      }
      if (list) {
        return Response.json([
          {
            number: 7,
            html_url: 'https://github.com/org/backend/pull/7',
            state: 'open',
            head: { ref: 'factory/PROJ-1' },
          },
        ]);
      }
      return Response.json({
        number: 7,
        html_url: 'https://github.com/org/backend/pull/7',
        state: 'open',
      });
    };
    const octokit = createGithub('token', fetchImpl);
    const created = await openOrUpdateGithubPullRequest(octokit, {
      repo: 'org/backend',
      branch: 'factory/PROJ-1',
      baseBranch: 'main',
      title: 'PROJ-1',
      body: 'first',
    });
    const updated = await openOrUpdateGithubPullRequest(octokit, {
      repo: 'org/backend',
      branch: 'factory/PROJ-1',
      baseBranch: 'main',
      title: 'PROJ-1',
      body: 'second',
    });
    expect(created).toMatchObject({ created: true, number: 7 });
    expect(updated).toMatchObject({ created: false, number: 7 });
  });

  it('keeps an existing pull request when the token cannot update it', async () => {
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/pulls?')) {
        return Response.json([
          {
            number: 7,
            html_url: 'https://github.com/org/backend/pull/7',
            state: 'open',
            head: { ref: 'factory/KAN-7' },
          },
        ]);
      }
      if (method === 'PATCH') {
        return Response.json(
          { message: 'Resource not accessible by personal access token' },
          { status: 403 },
        );
      }
      return Response.json({});
    };
    const octokit = createGithub('token', fetchImpl);
    const existing = await openOrUpdateGithubPullRequest(octokit, {
      repo: 'org/backend',
      branch: 'factory/KAN-7',
      baseBranch: 'main',
      title: 'KAN-7',
      body: 'body',
    });
    expect(existing).toMatchObject({
      created: false,
      number: 7,
      url: 'https://github.com/org/backend/pull/7',
    });
  });

  it('exchanges a GitHub App JWT for an installation token', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    let authorization = '';
    const token = await githubInstallationToken({
      appId: '123',
      privateKey: pem,
      installationId: '99',
      fetchImpl: async (_input, init) => {
        authorization = new Headers(init?.headers).get('authorization') ?? '';
        return Response.json({ token: 'ghs_test' });
      },
    });
    expect(token).toBe('ghs_test');
    expect(authorization.startsWith('Bearer ')).toBe(true);
  });
});
