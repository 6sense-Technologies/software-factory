export interface JiraComment {
  id: string;
  authorAccountId: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface JiraAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface JiraIssue {
  key: string;
  projectKey: string;
  summary: string;
  description: string;
  status: string;
  labels: string[];
  comments: JiraComment[];
  attachments: JiraAttachment[];
  updatedAt: string;
}

export interface JiraTransitionResult {
  ok: boolean;
  warning?: string;
}

export interface JiraPort {
  getIssue(key: string): Promise<JiraIssue>;
  getComments(key: string): Promise<JiraComment[]>;
  addComment(key: string, body: string): Promise<JiraComment>;
  updateComment(key: string, commentId: string, body: string): Promise<JiraComment>;
  transition(key: string, statusName: string): Promise<JiraTransitionResult>;
  addLabel(key: string, label: string): Promise<void>;
  removeLabel(key: string, label: string): Promise<void>;
  attachFile(key: string, filename: string, content: Buffer): Promise<void>;
  assign(key: string, accountId: string): Promise<void>;
}

export function commentMarker(runId: string, step: string): string {
  return `[factory:run=${runId}:step=${step}]`;
}

export async function upsertMarkedComment(
  jira: JiraPort,
  issueKey: string,
  runId: string,
  step: string,
  body: string,
): Promise<JiraComment> {
  const marker = commentMarker(runId, step);
  const marked = body.includes(marker) ? body : `${body}\n\n${marker}`;
  const comments = await jira.getComments(issueKey);
  const existing = comments.find((comment) => comment.body.includes(marker));
  if (existing) return jira.updateComment(issueKey, existing.id, marked);
  return jira.addComment(issueKey, marked);
}
