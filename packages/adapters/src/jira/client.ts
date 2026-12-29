import type { JiraComment, JiraIssue, JiraPort, JiraTransitionResult } from '@factory/core';
import { adfToMarkdown, markdownToAdf } from './adf.js';

export interface JiraClientOptions {
  baseUrl: string;
  email: string;
  token: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface JiraError extends Error {
  status: number;
  retryAfterMs?: number;
}

function jitter(attempt: number, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined) return retryAfterMs;
  const base = Math.min(1_000 * 2 ** (attempt - 1), 8_000);
  return base + Math.floor(Math.random() * 200);
}

async function withRetry<T>(
  run: () => Promise<T>,
  sleep: (ms: number) => Promise<void>,
): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      last = error;
      const status =
        typeof error === 'object' && error && 'status' in error ? Number(error.status) : 0;
      const retryAfterMs =
        typeof error === 'object' && error && 'retryAfterMs' in error
          ? Number(error.retryAfterMs)
          : undefined;
      if (attempt === 5 || (status !== 429 && status < 500)) throw error;
      await sleep(jitter(attempt, Number.isFinite(retryAfterMs) ? retryAfterMs : undefined));
    }
  }
  throw last;
}

export class JiraClient implements JiraPort {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: JiraClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async getIssue(key: string): Promise<JiraIssue> {
    const body = await this.request<Record<string, unknown>>(
      'GET',
      `/rest/api/3/issue/${key}?fields=summary,description,status,labels,comment,attachment,updated`,
    );
    return this.mapIssue(key, body);
  }

  async getComments(key: string): Promise<JiraComment[]> {
    return (await this.getIssue(key)).comments;
  }

  async addComment(key: string, body: string): Promise<JiraComment> {
    const created = await this.request<{ id: string }>(
      'POST',
      `/rest/api/3/issue/${key}/comment`,
      { body: markdownToAdf(body) },
    );
    return {
      id: created.id,
      authorAccountId: 'bot',
      body,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  async updateComment(key: string, commentId: string, body: string): Promise<JiraComment> {
    await this.request('PUT', `/rest/api/3/issue/${key}/comment/${commentId}`, {
      body: markdownToAdf(body),
    });
    return {
      id: commentId,
      authorAccountId: 'bot',
      body,
      createdAt: '',
      updatedAt: new Date().toISOString(),
    };
  }

  async transition(key: string, statusName: string): Promise<JiraTransitionResult> {
    const listed = await this.request<{ transitions: Array<{ id: string; name: string }> }>(
      'GET',
      `/rest/api/3/issue/${key}/transitions`,
    );
    const match = listed.transitions.find((item) => item.name === statusName);
    if (!match) return { ok: false, warning: `status ${statusName} is not in the workflow` };
    await this.request('POST', `/rest/api/3/issue/${key}/transitions`, {
      transition: { id: match.id },
    });
    return { ok: true };
  }

  async addLabel(key: string, label: string): Promise<void> {
    await this.request('PUT', `/rest/api/3/issue/${key}`, { update: { labels: [{ add: label }] } });
  }

  async removeLabel(key: string, label: string): Promise<void> {
    await this.request('PUT', `/rest/api/3/issue/${key}`, {
      update: { labels: [{ remove: label }] },
    });
  }

  async attachFile(key: string, filename: string, content: Buffer): Promise<void> {
    const form = new FormData();
    form.set('file', new Blob([content]), filename);
    await this.request('POST', `/rest/api/3/issue/${key}/attachments`, form, {
      'X-Atlassian-Token': 'no-check',
    });
  }

  async assign(key: string, accountId: string): Promise<void> {
    await this.request('PUT', `/rest/api/3/issue/${key}/assignee`, { accountId });
  }

  private async request<T>(
    method: string,
    pathname: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    return withRetry(async () => {
      const response = await this.fetchImpl(`${this.options.baseUrl}${pathname}`, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${this.options.email}:${this.options.token}`).toString('base64')}`,
          accept: 'application/json',
          ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
      });
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = response.headers.get('retry-after');
        const error = new Error(`jira ${response.status}`) as JiraError;
        error.status = response.status;
        if (retryAfter) error.retryAfterMs = Number(retryAfter) * 1_000;
        throw error;
      }
      if (!response.ok) throw new Error(`jira ${response.status}`);
      if (response.status === 204) return undefined as T;
      return (await response.json()) as T;
    }, this.sleep);
  }

  private mapIssue(key: string, body: Record<string, unknown>): JiraIssue {
    const fields = (body.fields ?? {}) as Record<string, unknown>;
    const comments = (
      (fields.comment as { comments?: Array<Record<string, unknown>> } | undefined)?.comments ?? []
    ).map((comment) => ({
      id: String(comment.id),
      authorAccountId: String(
        (comment.author as { accountId?: string } | undefined)?.accountId ?? '',
      ),
      body: adfToMarkdown(comment.body),
      createdAt: String(comment.created ?? ''),
      updatedAt: String(comment.updated ?? ''),
    }));
    const attachments = (
      (fields.attachment as Array<Record<string, unknown>> | undefined) ?? []
    ).map((item) => ({
      id: String(item.id),
      filename: String(item.filename),
      mimeType: String(item.mimeType ?? 'application/octet-stream'),
      size: Number(item.size ?? 0),
    }));
    return {
      key,
      projectKey: key.split('-')[0] ?? '',
      summary: String(fields.summary ?? ''),
      description: adfToMarkdown(fields.description),
      status: String((fields.status as { name?: string } | undefined)?.name ?? ''),
      labels: ((fields.labels as string[] | undefined) ?? []).map(String),
      comments,
      attachments,
      updatedAt: String(fields.updated ?? ''),
    };
  }
}
