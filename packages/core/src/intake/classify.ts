import type { RunState } from '../domain/states.js';

export const WEBHOOK_KINDS = [
  'trigger',
  'spec_approval',
  'spec_rejection',
  'change_request',
  'cancel',
  'info_provided',
  'ignore',
] as const;

export type WebhookKind = (typeof WEBHOOK_KINDS)[number];

export interface ClassifyInput {
  webhookEvent: string;
  labels?: string[];
  status?: string;
  changelog?: Array<{ field: string; toString?: string | null; fromString?: string | null }>;
  commentBody?: string;
  commentAuthor?: string;
  botAccountId: string;
  triggerLabel: string;
  readyStatus: string;
  approvedStatus: string;
  changesStatus: string;
  runState?: RunState | null;
}

export function classifyJiraEvent(input: ClassifyInput): WebhookKind {
  if (input.commentAuthor && input.commentAuthor === input.botAccountId) return 'ignore';
  const body = input.commentBody?.trim() ?? '';
  if (body.startsWith('/cancel')) return 'cancel';
  if (body.startsWith('/approve')) return 'spec_approval';
  if (body.startsWith('/reject')) return 'spec_rejection';
  if (input.runState === 'NEEDS_INFO' && body.length > 0 && !body.startsWith('/'))
    return 'info_provided';
  const labelChange = input.changelog?.find((item) => item.field === 'labels');
  if (
    labelChange?.toString?.split(' ').includes(input.triggerLabel) &&
    !labelChange.fromString?.split(' ').includes(input.triggerLabel)
  ) {
    return 'trigger';
  }
  if (
    labelChange?.fromString?.split(' ').includes(input.triggerLabel) &&
    !labelChange.toString?.split(' ').includes(input.triggerLabel)
  ) {
    return 'cancel';
  }
  const statusChange = input.changelog?.find((item) => item.field === 'status');
  const nextStatus = statusChange?.toString ?? undefined;
  if (nextStatus === input.readyStatus) return 'trigger';
  if (nextStatus === input.approvedStatus) return 'spec_approval';
  if (nextStatus === input.changesStatus) {
    return input.runState === 'AWAITING_SPEC_APPROVAL' ? 'spec_rejection' : 'change_request';
  }
  if (input.webhookEvent === 'jira:issue_deleted') return 'cancel';
  if (body.length > 0 && input.runState === 'AWAITING_MERGE') return 'change_request';
  return 'ignore';
}
