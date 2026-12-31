import { z } from 'zod';
import {
  artifactKindSchema,
  feedbackDecisionSchema,
  feedbackGateSchema,
  issueStatusSchema,
  runStateSchema,
  runTypeSchema,
  type ArtifactKind,
  type FeedbackDecision,
  type FeedbackGate,
  type IssueStatus,
  type RunState,
  type RunType,
} from './states.js';

export const budgetLimitsSchema = z
  .object({
    maxCostUsd: z.number().positive(),
    maxTokens: z.number().int().positive(),
    maxStageWallMs: z.number().int().positive(),
    maxAttempts: z.number().int().positive(),
  })
  .strict();

export type BudgetLimits = z.infer<typeof budgetLimitsSchema>;

export const attemptCountsSchema = z.record(z.string(), z.number().int().nonnegative());
export type AttemptCounts = z.infer<typeof attemptCountsSchema>;

export interface Issue {
  id: string;
  jiraKey: string;
  jiraProject: string;
  repo: string | null;
  baseBranch: string | null;
  workBranch: string | null;
  prUrl: string | null;
  prNumber: number | null;
  currentSpecVersion: number;
  status: IssueStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface Run {
  id: string;
  issueId: string;
  parentRunId: string | null;
  type: RunType;
  state: RunState;
  stateReason: string | null;
  attemptCounts: AttemptCounts;
  budgetLimits: BudgetLimits;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  startedAt: Date | null;
  finishedAt: Date | null;
  lockedBy: string | null;
  lockExpiresAt: Date | null;
  cancelRequested: boolean;
  triggerEventId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RunEvent {
  id: string;
  runId: string;
  kind: string;
  eventType: string | null;
  stage: string | null;
  position: number;
  fromState: RunState | null;
  toState: RunState | null;
  payload: unknown;
  actor: string;
  createdAt: Date;
}

export interface Artifact {
  id: string;
  runId: string;
  issueId: string;
  kind: ArtifactKind;
  version: number;
  storagePath: string;
  sha256: string;
  sizeBytes: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface WebhookEvent {
  id: string;
  source: string;
  externalEventId: string;
  payloadHash: string;
  receivedAt: Date;
  processed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Feedback {
  id: string;
  runId: string;
  gate: FeedbackGate;
  decision: FeedbackDecision;
  comment: string;
  actor: string;
  specVersion: number | null;
  specSha256: string | null;
  externalEventId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewIssue {
  jiraKey: string;
  jiraProject: string;
  repo?: string | null;
  baseBranch?: string | null;
  workBranch?: string | null;
  status?: IssueStatus;
}

export interface NewRun {
  issueId: string;
  parentRunId?: string | null;
  type: RunType;
  state?: RunState;
  stateReason?: string | null;
  budgetLimits: BudgetLimits;
  triggerEventId?: string | null;
}

export interface TransitionWrite {
  runId: string;
  fromState: RunState;
  toState: RunState;
  stateReason?: string | null;
  actor: string;
  kind: string;
  eventType?: string | null;
  stage?: string | null;
  payload?: unknown;
  patch?: Partial<
    Pick<
      Run,
      | 'attemptCounts'
      | 'tokensIn'
      | 'tokensOut'
      | 'costUsd'
      | 'cancelRequested'
      | 'startedAt'
      | 'finishedAt'
    >
  >;
}

export interface NewArtifact {
  runId: string;
  issueId: string;
  kind: ArtifactKind;
  version: number;
  storagePath: string;
  sha256: string;
  sizeBytes: number;
}

export interface NewWebhookEvent {
  source: string;
  externalEventId: string;
  payloadHash: string;
}

export interface NewFeedback {
  runId: string;
  gate: FeedbackGate;
  decision: FeedbackDecision;
  comment: string;
  actor: string;
  specVersion?: number | null;
  specSha256?: string | null;
  externalEventId?: string | null;
}

export interface NewRunEvent {
  runId: string;
  kind: string;
  eventType: string;
  stage: string | null;
  actor: string;
  fromState?: RunState | null;
  toState?: RunState | null;
  payload?: unknown;
  attempt?: number;
}

export interface ContextSnapshot {
  id: string;
  runId: string;
  issueId: string;
  stage: string;
  attempt: number;
  inputArtifactIds: string[];
  specVersion: number | null;
  specSha256: string | null;
  repositoryCommit: string | null;
  knowledgeVersion: string | null;
  promptVersion: string;
  model: string | null;
  modelConfig: Record<string, unknown>;
  createdAt: Date;
}

export interface NewContextSnapshot {
  runId: string;
  issueId: string;
  stage: string;
  attempt: number;
  inputArtifactIds: string[];
  specVersion: number | null;
  specSha256: string | null;
  repositoryCommit: string | null;
  knowledgeVersion: string | null;
  promptVersion: string;
  model: string | null;
  modelConfig: Record<string, unknown>;
}

export interface PromptUsage {
  id: string;
  runId: string;
  stage: string;
  prompt: string;
  callIndex: number;
  model: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  actualInputTokens: number;
  actualOutputTokens: number;
  costUsd: number;
  createdAt: Date;
}

export interface NewPromptUsage {
  runId: string;
  stage: string;
  prompt: string;
  callIndex: number;
  model: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  actualInputTokens: number;
  actualOutputTokens: number;
  costUsd: number;
}

export interface ProjectKnowledge {
  id: string;
  projectKey: string;
  slug: string;
  version: number;
  title: string;
  source: string;
  content: string;
  contentSha256: string;
  createdAt: Date;
}

export interface NewProjectKnowledge {
  projectKey: string;
  slug: string;
  title: string;
  source: string;
  content: string;
}

export const issueStatusParse = issueStatusSchema;
export const runStateParse = runStateSchema;
export const runTypeParse = runTypeSchema;
export const artifactKindParse = artifactKindSchema;
export const feedbackGateParse = feedbackGateSchema;
export const feedbackDecisionParse = feedbackDecisionSchema;
