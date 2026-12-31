import type {
  Artifact,
  ContextSnapshot,
  Feedback,
  Issue,
  NewArtifact,
  NewContextSnapshot,
  NewFeedback,
  NewIssue,
  NewProjectKnowledge,
  NewPromptUsage,
  NewRun,
  NewRunEvent,
  NewWebhookEvent,
  ProjectKnowledge,
  PromptUsage,
  Run,
  RunEvent,
  TransitionWrite,
  WebhookEvent,
} from '../domain/types.js';
import type { RunState } from '../domain/states.js';

export interface IssuePatch {
  repo?: string | null;
  baseBranch?: string | null;
  workBranch?: string | null;
  prUrl?: string | null;
  prNumber?: number | null;
  currentSpecVersion?: number;
  status?: Issue['status'];
}

export interface FactoryStore {
  insertIssue(input: NewIssue): Promise<Issue>;
  findIssueById(id: string): Promise<Issue | null>;
  findIssueByKey(jiraKey: string): Promise<Issue | null>;
  listIssues(): Promise<Issue[]>;
  updateIssue(id: string, patch: IssuePatch): Promise<Issue>;

  insertRun(input: NewRun): Promise<Run>;
  findRunById(id: string): Promise<Run | null>;
  listRuns(): Promise<Run[]>;
  listRunsByIssue(issueId: string): Promise<Run[]>;
  findActiveRunByIssue(issueId: string): Promise<Run | null>;
  countActiveRunsForProject(jiraProject: string): Promise<number>;
  countRunsForProjectSince(jiraProject: string, since: Date): Promise<number>;
  listStuckRuns(now: Date): Promise<Run[]>;
  listRunsInStates(states: readonly RunState[]): Promise<Run[]>;
  setLock(runId: string, lockedBy: string, lockExpiresAt: Date): Promise<void>;
  clearLock(runId: string, lockedBy: string): Promise<void>;
  requestCancel(runId: string): Promise<void>;
  addUsage(runId: string, tokensIn: number, tokensOut: number, costUsd: number): Promise<Run>;
  commitTransition(input: TransitionWrite): Promise<Run>;
  listEvents(runId: string): Promise<RunEvent[]>;

  insertArtifact(input: NewArtifact): Promise<Artifact>;
  listArtifacts(issueId: string, kind?: Artifact['kind']): Promise<Artifact[]>;
  listArtifactsByRun(runId: string, kind?: Artifact['kind']): Promise<Artifact[]>;

  recordWebhookEvent(input: NewWebhookEvent): Promise<{ inserted: boolean; event: WebhookEvent }>;
  markWebhookProcessed(id: string): Promise<void>;

  insertFeedback(input: NewFeedback): Promise<Feedback>;
  listFeedback(runId: string): Promise<Feedback[]>;

  appendEvent(input: NewRunEvent): Promise<RunEvent>;
  insertContextSnapshot(input: NewContextSnapshot): Promise<ContextSnapshot>;
  listContextSnapshots(runId: string): Promise<ContextSnapshot[]>;
  insertPromptUsage(input: NewPromptUsage): Promise<PromptUsage>;
  listPromptUsages(runId: string): Promise<PromptUsage[]>;
  insertProjectKnowledge(input: NewProjectKnowledge): Promise<ProjectKnowledge>;
  listProjectKnowledge(projectKey: string): Promise<ProjectKnowledge[]>;
}

export type { RunState };
