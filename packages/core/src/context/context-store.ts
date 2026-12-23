import type { ArtifactKind } from '../domain/states.js';
import { NotFoundError } from '../domain/errors.js';
import type {
  Artifact,
  ContextSnapshot,
  Feedback,
  Issue,
  ProjectKnowledge,
  Run,
  RunEvent,
} from '../domain/types.js';
import type { ArtifactStore } from '../ports/artifacts.js';
import type { FactoryStore } from '../ports/repository.js';
import type { ArtifactView, KnowledgeView, TextArtifact } from './context-types.js';

export interface ContextStoreDeps {
  store: FactoryStore;
  artifacts: ArtifactStore;
}

export interface LoadedRunContext {
  run: Run;
  issue: Issue;
  events: RunEvent[];
  feedback: Feedback[];
  artifacts: Artifact[];
  knowledge: ProjectKnowledge[];
  snapshots: ContextSnapshot[];
}

export async function loadRunContext(
  runId: string,
  deps: ContextStoreDeps,
): Promise<LoadedRunContext> {
  const run = await deps.store.findRunById(runId);
  if (!run) throw new NotFoundError('run', runId);
  const issue = await deps.store.findIssueById(run.issueId);
  if (!issue) throw new NotFoundError('issue', run.issueId);
  const [events, feedback, artifacts, knowledge, snapshots] = await Promise.all([
    deps.store.listEvents(run.id),
    deps.store.listFeedback(run.id),
    deps.store.listArtifactsByRun(run.id),
    deps.store.listProjectKnowledge(issue.jiraProject),
    deps.store.listContextSnapshots(run.id),
  ]);
  return { run, issue, events, feedback, artifacts, knowledge, snapshots };
}

export function isolateArtifacts(
  rows: readonly Artifact[],
  runId: string,
  issueId: string,
): Artifact[] {
  return rows.filter((row) => row.runId === runId && row.issueId === issueId);
}

export function isolateKnowledge(
  rows: readonly ProjectKnowledge[],
  projectKey: string,
): KnowledgeView[] {
  return rows
    .filter((row) => row.projectKey === projectKey)
    .map((row) => ({
      id: row.id,
      projectKey: row.projectKey,
      slug: row.slug,
      version: row.version,
      title: row.title,
      source: row.source,
      contentSha256: row.contentSha256,
      content: row.content,
    }));
}

export function latestArtifact(
  rows: readonly Artifact[],
  kind: ArtifactKind,
): Artifact | undefined {
  return rows
    .filter((row) => row.kind === kind)
    .sort((left, right) => left.version - right.version)
    .at(-1);
}

export async function loadTextArtifact(store: ArtifactStore, row: Artifact): Promise<TextArtifact> {
  const text = (await store.get(row.storagePath)).toString('utf8');
  return { ref: toArtifactView(row), text };
}

export async function loadLatestText(
  store: ArtifactStore,
  rows: readonly Artifact[],
  kind: ArtifactKind,
): Promise<TextArtifact | null> {
  const row = latestArtifact(rows, kind);
  if (!row) return null;
  return loadTextArtifact(store, row);
}

export function toArtifactView(row: Artifact): ArtifactView {
  return {
    id: row.id,
    issueId: row.issueId,
    runId: row.runId,
    kind: row.kind,
    version: row.version,
    sha256: row.sha256,
    storagePath: row.storagePath,
  };
}
