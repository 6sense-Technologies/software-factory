import type { JiraComment, JiraIssue, JiraPort, JiraTransitionResult } from '@factory/core';
import { randomUUID } from 'node:crypto';

export class FakeJira implements JiraPort {
  readonly issues = new Map<string, JiraIssue>();
  readonly missingStatuses = new Set<string>();
  transitions: Array<{ key: string; status: string }> = [];
  failTimes = 0;

  seed(issue: JiraIssue): void {
    this.issues.set(issue.key, structuredClone(issue));
  }

  async getIssue(key: string): Promise<JiraIssue> {
    this.maybeFail();
    const issue = this.issues.get(key);
    if (!issue) throw new Error(`jira issue ${key} not found`);
    return structuredClone(issue);
  }

  async getComments(key: string): Promise<JiraComment[]> {
    return (await this.getIssue(key)).comments;
  }

  async addComment(key: string, body: string): Promise<JiraComment> {
    const issue = this.must(key);
    const now = new Date().toISOString();
    const comment: JiraComment = {
      id: randomUUID(),
      authorAccountId: 'bot',
      body,
      createdAt: now,
      updatedAt: now,
    };
    issue.comments.push(comment);
    return structuredClone(comment);
  }

  async updateComment(key: string, commentId: string, body: string): Promise<JiraComment> {
    const issue = this.must(key);
    const comment = issue.comments.find((item) => item.id === commentId);
    if (!comment) throw new Error(`comment ${commentId} not found`);
    comment.body = body;
    comment.updatedAt = new Date().toISOString();
    return structuredClone(comment);
  }

  async transition(key: string, statusName: string): Promise<JiraTransitionResult> {
    this.transitions.push({ key, status: statusName });
    if (this.missingStatuses.has(statusName)) {
      return { ok: false, warning: `status ${statusName} is not in the workflow` };
    }
    const issue = this.must(key);
    issue.status = statusName;
    return { ok: true };
  }

  async addLabel(key: string, label: string): Promise<void> {
    const issue = this.must(key);
    if (!issue.labels.includes(label)) issue.labels.push(label);
  }

  async removeLabel(key: string, label: string): Promise<void> {
    const issue = this.must(key);
    issue.labels = issue.labels.filter((item) => item !== label);
  }

  async attachFile(key: string, filename: string, content: Buffer): Promise<void> {
    const issue = this.must(key);
    issue.attachments.push({
      id: randomUUID(),
      filename,
      mimeType: 'text/plain',
      size: content.byteLength,
    });
  }

  async assign(key: string, _accountId: string): Promise<void> {
    this.must(key);
  }

  private must(key: string): JiraIssue {
    const issue = this.issues.get(key);
    if (!issue) throw new Error(`jira issue ${key} not found`);
    return issue;
  }

  private maybeFail(): void {
    if (this.failTimes > 0) {
      this.failTimes -= 1;
      const error = new Error('jira unavailable') as Error & { status: number };
      error.status = 503;
      throw error;
    }
  }
}
