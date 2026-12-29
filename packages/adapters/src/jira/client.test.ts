import { upsertMarkedComment } from '@factory/core';
import { describe, expect, it } from 'vitest';
import { JiraClient } from './client.js';
import { statusNameFor } from './mapping.js';

describe('jira client', () => {
  it('retries 429 using Retry-After and skips a missing status', async () => {
    const calls: string[] = [];
    let issueGets = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/transitions') && (init?.method ?? 'GET') === 'GET') {
        return Response.json({ transitions: [{ id: '11', name: 'In Review' }] });
      }
      if (url.includes('/comment') && (init?.method === 'POST' || init?.method === 'PUT')) {
        const payload = JSON.parse(String(init.body)) as { body?: { type?: string } };
        if (payload.body?.type !== 'doc') return new Response('missing body', { status: 400 });
        return Response.json({ id: 'c1' });
      }
      if (url.includes('/issue/PROJ-1') && (init?.method ?? 'GET') === 'GET') {
        issueGets += 1;
        if (issueGets === 1) {
          return new Response('slow', { status: 429, headers: { 'retry-after': '0' } });
        }
        return Response.json({
          fields: {
            summary: 'Health',
            description: {
              type: 'doc',
              version: 1,
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Given a service' }] },
              ],
            },
            status: { name: 'Ready for Factory' },
            labels: ['factory'],
            comment: { comments: [] },
            attachment: [{ id: 'a1', filename: 'shot.png', mimeType: 'image/png', size: 10 }],
            updated: '2026-01-01T00:00:00.000Z',
          },
        });
      }
      return Response.json({});
    };
    const client = new JiraClient({
      baseUrl: 'https://example.atlassian.net',
      email: 'bot@example.com',
      token: 'token',
      fetchImpl,
      sleep: async () => {},
    });
    const issue = await client.getIssue('PROJ-1');
    expect(issue.description).toContain('Given a service');
    expect(issue.attachments[0]?.filename).toBe('shot.png');
    expect(calls.filter((call) => call.includes('/issue/PROJ-1?'))).toHaveLength(2);
    const missing = await client.transition('PROJ-1', 'Spec Review');
    expect(missing.ok).toBe(false);
    const present = await client.transition('PROJ-1', 'In Review');
    expect(present.ok).toBe(true);
    await upsertMarkedComment(client, 'PROJ-1', 'run-1', 'spec_ready', 'spec body');
    await upsertMarkedComment(client, 'PROJ-1', 'run-1', 'spec_ready', 'spec body revised');
    const posts = calls.filter((call) => call.includes('/comment') && call.startsWith('POST'));
    expect(posts.length).toBeGreaterThan(0);
    expect(statusNameFor('needs_human', { needs_human: 'Needs Human' })).toBe('Needs Human');
    expect(statusNameFor('unknown', {})).toBeUndefined();
  });
});
