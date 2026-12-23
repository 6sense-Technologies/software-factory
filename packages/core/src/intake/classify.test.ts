import { describe, expect, it } from 'vitest';
import { classifyJiraEvent, type ClassifyInput } from './classify.js';

const base: ClassifyInput = {
  webhookEvent: 'jira:issue_updated',
  botAccountId: 'bot',
  triggerLabel: 'factory',
  readyStatus: 'Ready for Factory',
  approvedStatus: 'Spec Approved',
  changesStatus: 'Changes Requested',
};

describe('jira classifier', () => {
  it.each([
    [{ ...base, changelog: [{ field: 'labels', fromString: '', toString: 'factory' }] }, 'trigger'],
    [{ ...base, changelog: [{ field: 'status', toString: 'Ready for Factory' }] }, 'trigger'],
    [{ ...base, commentBody: '/approve ship', commentAuthor: 'human' }, 'spec_approval'],
    [{ ...base, changelog: [{ field: 'status', toString: 'Spec Approved' }] }, 'spec_approval'],
    [
      {
        ...base,
        commentBody: '/reject add tests',
        commentAuthor: 'human',
        runState: 'AWAITING_SPEC_APPROVAL' as const,
      },
      'spec_rejection',
    ],
    [
      {
        ...base,
        changelog: [{ field: 'status', toString: 'Changes Requested' }],
        runState: 'AWAITING_MERGE' as const,
      },
      'change_request',
    ],
    [{ ...base, commentBody: '/cancel', commentAuthor: 'human' }, 'cancel'],
    [{ ...base, changelog: [{ field: 'labels', fromString: 'factory', toString: '' }] }, 'cancel'],
    [{ ...base, webhookEvent: 'jira:issue_deleted' }, 'cancel'],
    [
      {
        ...base,
        commentBody: 'here are the criteria',
        commentAuthor: 'human',
        runState: 'NEEDS_INFO' as const,
      },
      'info_provided',
    ],
    [{ ...base, commentBody: '/approve', commentAuthor: 'bot' }, 'ignore'],
    [{ ...base, webhookEvent: 'jira:issue_created' }, 'ignore'],
    [
      {
        ...base,
        commentBody: 'please change the copy',
        commentAuthor: 'human',
        runState: 'AWAITING_MERGE' as const,
      },
      'change_request',
    ],
  ] satisfies Array<[ClassifyInput, string]>)('classifies %#', (input, kind) => {
    expect(classifyJiraEvent(input)).toBe(kind);
  });
});
