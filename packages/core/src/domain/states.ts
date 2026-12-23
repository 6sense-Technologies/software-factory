import { z } from 'zod';

export const RUN_STATES = [
  'RECEIVED',
  'INPUT_CHECK',
  'NEEDS_INFO',
  'SPEC_RUNNING',
  'AWAITING_SPEC_APPROVAL',
  'BUILD_RUNNING',
  'TEST_RUNNING',
  'CI_RUNNING',
  'PR_OPENING',
  'AWAITING_MERGE',
  'DONE',
  'CLOSED',
  'CANCELLED',
  'NEEDS_HUMAN',
  'FAILED',
  'STALE',
] as const;

export const runStateSchema = z.enum(RUN_STATES);
export type RunState = z.infer<typeof runStateSchema>;

export const TERMINAL_STATES = ['DONE', 'CLOSED', 'CANCELLED', 'FAILED'] as const;
export type TerminalState = (typeof TERMINAL_STATES)[number];

export const WAIT_STATES = [
  'AWAITING_SPEC_APPROVAL',
  'AWAITING_MERGE',
  'NEEDS_INFO',
  'NEEDS_HUMAN',
  'STALE',
] as const;

export const RUNNING_STATES = [
  'RECEIVED',
  'INPUT_CHECK',
  'SPEC_RUNNING',
  'BUILD_RUNNING',
  'TEST_RUNNING',
  'CI_RUNNING',
  'PR_OPENING',
] as const;

const terminalSet: ReadonlySet<string> = new Set(TERMINAL_STATES);
const waitSet: ReadonlySet<string> = new Set(WAIT_STATES);
const runningSet: ReadonlySet<string> = new Set(RUNNING_STATES);

export function isTerminal(state: RunState): state is TerminalState {
  return terminalSet.has(state);
}

export function isWaitState(state: RunState): boolean {
  return waitSet.has(state);
}

export function isRunningState(state: RunState): boolean {
  return runningSet.has(state);
}

export const ISSUE_STATUSES = ['active', 'merged', 'closed', 'abandoned'] as const;
export const issueStatusSchema = z.enum(ISSUE_STATUSES);
export type IssueStatus = z.infer<typeof issueStatusSchema>;

export const RUN_TYPES = ['initial', 'change', 'resume'] as const;
export const runTypeSchema = z.enum(RUN_TYPES);
export type RunType = z.infer<typeof runTypeSchema>;

export const ARTIFACT_KINDS = [
  'srs',
  'input_report',
  'spec',
  'tests',
  'test_report',
  'ci_report',
  'summary',
  'diff',
  'transcript',
  'discovery',
] as const;
export const artifactKindSchema = z.enum(ARTIFACT_KINDS);
export type ArtifactKind = z.infer<typeof artifactKindSchema>;

export const FEEDBACK_GATES = ['spec', 'merge'] as const;
export const FEEDBACK_DECISIONS = ['approved', 'rejected'] as const;
export const feedbackGateSchema = z.enum(FEEDBACK_GATES);
export const feedbackDecisionSchema = z.enum(FEEDBACK_DECISIONS);
export type FeedbackGate = z.infer<typeof feedbackGateSchema>;
export type FeedbackDecision = z.infer<typeof feedbackDecisionSchema>;
