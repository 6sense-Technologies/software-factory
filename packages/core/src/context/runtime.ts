import type { ProjectKnowledge } from '../domain/types.js';
import type { JiraIssue } from '../ports/jira.js';
import type { FactoryStore } from '../ports/repository.js';

export const RUNTIME_KNOWLEDGE_SLUG = 'runtime';

export const RUNTIME_QUESTIONS = [
  'What application stack and language versions does this project use?',
  'Which database and version does this project use? Reply none if there is no database.',
  'Which services does this project depend on? Reply none if there are no extra services.',
  'Which runtime, package manager, and tool versions should the factory use?',
] as const;

export function hasRuntimeKnowledge(rows: readonly ProjectKnowledge[]): boolean {
  return rows.some((row) => row.slug === RUNTIME_KNOWLEDGE_SLUG && row.content.trim().length > 0);
}

export function askedRuntimeQuestions(questions: readonly string[]): boolean {
  return RUNTIME_QUESTIONS.some((question) => questions.includes(question));
}

export function latestHumanAnswer(issue: JiraIssue): string {
  const comments = issue.comments
    .map((comment) => comment.body.trim())
    .filter((body) => body.length > 0 && !body.includes('[factory:run='));
  return comments.at(-1) ?? '';
}

export async function saveRuntimeKnowledge(
  store: FactoryStore,
  projectKey: string,
  content: string,
): Promise<void> {
  const text = content.trim();
  if (text.length === 0) return;
  await store.insertProjectKnowledge({
    projectKey,
    slug: RUNTIME_KNOWLEDGE_SLUG,
    title: 'Project runtime',
    source: 'operator',
    content: text.slice(0, 20_000),
  });
}
