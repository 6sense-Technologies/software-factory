import { isRunningState, isTerminal, type RunState } from '../domain/states.js';

export const RUN_EVENTS = [
  'start',
  'input_sufficient',
  'input_insufficient',
  'high_risk',
  'spec_ready',
  'spec_approved',
  'spec_rejected',
  'approval_invalidated',
  'build_done',
  'tests_passed',
  'tests_failed',
  'spec_issue',
  'ci_passed',
  'ci_failed',
  'retries_exhausted',
  'pr_opened',
  'merged',
  'change_requested',
  'change_conflicts',
  'pr_closed',
  'cancel',
  'fail',
  'escalate',
  'info_provided',
  'questions_open',
  'retry',
  'mark_stale',
  'resume',
  'lock_expired',
  'reminder_sent',
] as const;

export type RunEventName = (typeof RUN_EVENTS)[number];

export type SideEffect =
  | { kind: 'jira.comment'; template: string }
  | { kind: 'jira.transition'; statusKey: string }
  | { kind: 'enqueue'; job: 'run.resume' };

export interface TransitionEdge {
  from: RunState | '*' | 'RUNNING';
  event: RunEventName;
  to: RunState | 'SAME' | 'TARGET';
  targets?: readonly RunState[];
  sideEffects: readonly SideEffect[];
}

const comment = (template: string): SideEffect => ({ kind: 'jira.comment', template });
const jiraStatus = (statusKey: string): SideEffect => ({ kind: 'jira.transition', statusKey });
const needsHuman: readonly SideEffect[] = [comment('needs_human'), jiraStatus('needs_human')];

const retryTargets = [
  'RECEIVED',
  'INPUT_CHECK',
  'SPEC_RUNNING',
  'BUILD_RUNNING',
  'TEST_RUNNING',
  'CI_RUNNING',
  'PR_OPENING',
] as const satisfies readonly RunState[];

const resumeTargets = [
  'INPUT_CHECK',
  'AWAITING_SPEC_APPROVAL',
  'AWAITING_MERGE',
] as const satisfies readonly RunState[];

export const TRANSITIONS: readonly TransitionEdge[] = [
  { from: 'RECEIVED', event: 'start', to: 'INPUT_CHECK', sideEffects: [] },
  { from: 'INPUT_CHECK', event: 'input_sufficient', to: 'SPEC_RUNNING', sideEffects: [] },
  {
    from: 'INPUT_CHECK',
    event: 'input_insufficient',
    to: 'NEEDS_INFO',
    sideEffects: [comment('needs_info')],
  },
  { from: 'INPUT_CHECK', event: 'high_risk', to: 'NEEDS_HUMAN', sideEffects: needsHuman },
  {
    from: 'NEEDS_INFO',
    event: 'info_provided',
    to: 'TARGET',
    targets: ['INPUT_CHECK', 'BUILD_RUNNING'],
    sideEffects: [],
  },
  {
    from: 'SPEC_RUNNING',
    event: 'spec_ready',
    to: 'AWAITING_SPEC_APPROVAL',
    sideEffects: [comment('spec_ready'), jiraStatus('spec_review')],
  },
  {
    from: 'AWAITING_SPEC_APPROVAL',
    event: 'spec_approved',
    to: 'BUILD_RUNNING',
    sideEffects: [comment('spec_approved')],
  },
  {
    from: 'AWAITING_SPEC_APPROVAL',
    event: 'spec_rejected',
    to: 'SPEC_RUNNING',
    sideEffects: [comment('spec_rejected')],
  },
  {
    from: 'AWAITING_SPEC_APPROVAL',
    event: 'mark_stale',
    to: 'STALE',
    sideEffects: [comment('stale')],
  },
  {
    from: 'AWAITING_SPEC_APPROVAL',
    event: 'reminder_sent',
    to: 'SAME',
    sideEffects: [comment('reminder')],
  },
  { from: 'BUILD_RUNNING', event: 'build_done', to: 'TEST_RUNNING', sideEffects: [] },
  {
    from: 'BUILD_RUNNING',
    event: 'questions_open',
    to: 'NEEDS_INFO',
    sideEffects: [comment('needs_info')],
  },
  {
    from: 'BUILD_RUNNING',
    event: 'approval_invalidated',
    to: 'AWAITING_SPEC_APPROVAL',
    sideEffects: [comment('approval_invalidated')],
  },
  { from: 'TEST_RUNNING', event: 'tests_passed', to: 'CI_RUNNING', sideEffects: [] },
  { from: 'TEST_RUNNING', event: 'tests_failed', to: 'BUILD_RUNNING', sideEffects: [] },
  {
    from: 'TEST_RUNNING',
    event: 'spec_issue',
    to: 'AWAITING_SPEC_APPROVAL',
    sideEffects: [comment('spec_issue')],
  },
  { from: 'TEST_RUNNING', event: 'retries_exhausted', to: 'NEEDS_HUMAN', sideEffects: needsHuman },
  { from: 'CI_RUNNING', event: 'ci_passed', to: 'PR_OPENING', sideEffects: [] },
  { from: 'CI_RUNNING', event: 'ci_failed', to: 'BUILD_RUNNING', sideEffects: [] },
  { from: 'CI_RUNNING', event: 'retries_exhausted', to: 'NEEDS_HUMAN', sideEffects: needsHuman },
  {
    from: 'PR_OPENING',
    event: 'pr_opened',
    to: 'AWAITING_MERGE',
    sideEffects: [comment('pr_opened'), jiraStatus('in_review')],
  },
  { from: 'AWAITING_MERGE', event: 'merged', to: 'DONE', sideEffects: [comment('merged')] },
  {
    from: 'AWAITING_MERGE',
    event: 'change_requested',
    to: 'BUILD_RUNNING',
    sideEffects: [comment('change_requested')],
  },
  {
    from: 'AWAITING_MERGE',
    event: 'change_conflicts',
    to: 'SPEC_RUNNING',
    sideEffects: [comment('change_conflicts')],
  },
  { from: 'AWAITING_MERGE', event: 'pr_closed', to: 'CLOSED', sideEffects: [comment('pr_closed')] },
  { from: 'AWAITING_MERGE', event: 'mark_stale', to: 'STALE', sideEffects: [comment('stale')] },
  {
    from: 'AWAITING_MERGE',
    event: 'reminder_sent',
    to: 'SAME',
    sideEffects: [comment('reminder')],
  },
  { from: 'NEEDS_HUMAN', event: 'retry', to: 'TARGET', targets: retryTargets, sideEffects: [] },
  { from: 'STALE', event: 'resume', to: 'TARGET', targets: resumeTargets, sideEffects: [] },
  {
    from: 'RUNNING',
    event: 'lock_expired',
    to: 'SAME',
    sideEffects: [{ kind: 'enqueue', job: 'run.resume' }],
  },
  { from: '*', event: 'cancel', to: 'CANCELLED', sideEffects: [comment('cancelled')] },
  { from: '*', event: 'fail', to: 'FAILED', sideEffects: [comment('failed')] },
  { from: '*', event: 'escalate', to: 'NEEDS_HUMAN', sideEffects: needsHuman },
];

function specificity(from: TransitionEdge['from']): number {
  if (from === '*') return 0;
  if (from === 'RUNNING') return 1;
  return 2;
}

function matches(edge: TransitionEdge, state: RunState): boolean {
  if (edge.from === state) return true;
  if (edge.from === 'RUNNING') return isRunningState(state);
  if (edge.from === '*') return !isTerminal(state);
  return false;
}

export function findEdge(state: RunState, event: string): TransitionEdge | undefined {
  const matchesEvent = TRANSITIONS.filter((edge) => edge.event === event && matches(edge, state));
  return matchesEvent.sort((a, b) => specificity(b.from) - specificity(a.from))[0];
}
