import { commentMarker, transition, upsertMarkedComment, type JiraIssue } from '@factory/core';
import { describe, expect, it } from 'vitest';
import { FakeJira } from './fake-jira.js';
import { MemoryArtifactStore } from './memory-artifacts.js';
import { MemoryFactoryStore, sampleBudget } from './memory-store.js';
import { MemoryQueue } from './support.js';

const issue: JiraIssue = {
  key: 'PROJ-7',
  projectKey: 'PROJ',
  summary: 'Add a health check',
  description: 'Given the service is up, when a client calls /health, then it returns 200.',
  status: 'Ready for Factory',
  labels: ['factory'],
  comments: [],
  attachments: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('fake run', () => {
  it('drives a received run to needs-info and posts one idempotent comment', async () => {
    const store = new MemoryFactoryStore();
    const jira = new FakeJira();
    jira.seed(issue);
    const artifacts = new MemoryArtifactStore();
    const queue = new MemoryQueue();
    const savedIssue = await store.insertIssue({
      jiraKey: issue.key,
      jiraProject: issue.projectKey,
      repo: 'org/backend',
      baseBranch: 'main',
    });
    let run = await store.insertRun({
      issueId: savedIssue.id,
      type: 'initial',
      budgetLimits: sampleBudget,
      triggerEventId: 'evt-1',
    });
    const first = await transition(run, { type: 'start', actor: 'system' }, store);
    run = first.run;
    const second = await transition(
      run,
      { type: 'input_insufficient', actor: 'system', reason: 'acceptance criteria missing' },
      store,
    );
    expect(second.run.state).toBe('NEEDS_INFO');
    const effect = second.sideEffects[0];
    expect(effect).toEqual({ kind: 'jira.comment', template: 'needs_info' });
    if (effect?.kind !== 'jira.comment') return;
    const body = `What is the expected status code?\n\n${commentMarker(second.run.id, effect.template)}`;
    await upsertMarkedComment(jira, issue.key, second.run.id, effect.template, body);
    await upsertMarkedComment(
      jira,
      issue.key,
      second.run.id,
      effect.template,
      `${body}\nmore detail`,
    );
    const comments = await jira.getComments(issue.key);
    expect(comments).toHaveLength(1);
    expect(comments[0]?.body).toContain('more detail');
    const ref = await artifacts.put({
      issueKey: issue.key,
      runId: second.run.id,
      kind: 'srs',
      version: 1,
      ext: 'md',
      content: Buffer.from(issue.description),
    });
    expect((await artifacts.get(ref.storagePath)).toString()).toBe(issue.description);
    await queue.enqueue({
      name: 'run.resume',
      issueKey: issue.key,
      eventId: 'evt-2',
      kind: 'info_provided',
    });
    expect(queue.jobs).toHaveLength(1);
    await expect(
      store.insertRun({ issueId: savedIssue.id, type: 'change', budgetLimits: sampleBudget }),
    ).rejects.toThrow(/non-terminal/);
  });
});
