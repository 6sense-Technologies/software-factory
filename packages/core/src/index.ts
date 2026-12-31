export {
  ARTIFACT_KINDS,
  FEEDBACK_DECISIONS,
  FEEDBACK_GATES,
  ISSUE_STATUSES,
  RUN_STATES,
  RUN_TYPES,
  RUNNING_STATES,
  TERMINAL_STATES,
  WAIT_STATES,
  artifactKindSchema,
  feedbackDecisionSchema,
  feedbackGateSchema,
  isRunningState,
  isTerminal,
  isWaitState,
  issueStatusSchema,
  runStateSchema,
  runTypeSchema,
} from './domain/states.js';
export type {
  ArtifactKind,
  FeedbackDecision,
  FeedbackGate,
  IssueStatus,
  RunState,
  RunType,
  TerminalState,
} from './domain/states.js';

export {
  ActiveRunExistsError,
  ConcurrentModificationError,
  DuplicateIssueError,
  DuplicateWebhookError,
  FactoryError,
  IllegalTransitionError,
  NotFoundError,
} from './domain/errors.js';

export { attemptCountsSchema, budgetLimitsSchema } from './domain/types.js';
export type {
  Artifact,
  AttemptCounts,
  BudgetLimits,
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
} from './domain/types.js';

export type { FactoryStore, IssuePatch } from './ports/repository.js';
export type { Clock } from './ports/clock.js';
export type { LogFields, Logger } from './ports/logger.js';
export type {
  LlmChatRequest,
  LlmChatResponse,
  LlmClient,
  LlmMessage,
  LlmStopReason,
  LlmToolCall,
  LlmToolSchema,
  LlmUsage,
} from './ports/llm.js';
export type { ExecOptions, ExecResult, Sandbox, SandboxStart } from './ports/sandbox.js';
export { commentMarker, upsertMarkedComment } from './ports/jira.js';
export type {
  JiraAttachment,
  JiraComment,
  JiraIssue,
  JiraPort,
  JiraTransitionResult,
} from './ports/jira.js';
export type { DiffFile, DiffStat, PullRequestRef, ScmPort } from './ports/scm.js';
export type { ArtifactRef, ArtifactStore } from './ports/artifacts.js';
export type { RunJob, RunJobName, RunQueue } from './ports/queue.js';
export type { Metrics } from './ports/metrics.js';

export { Budget, costUsd } from './agent/budget.js';
export type { BudgetLimitsInput, ModelPrice } from './agent/budget.js';
export { meterLlm } from './agent/meter.js';
export type { MeterLlmOptions } from './agent/meter.js';
export { estimateRequestTokens, estimateTokens, promptNameForStage } from './agent/tokens.js';
export { runAgent } from './agent/loop.js';
export type {
  AgentResult,
  AgentStopReason,
  RunAgentConfig,
  Tool,
  ToolContext,
} from './agent/loop.js';
export {
  PermissionError,
  assertCommandAllowed,
  globMatch,
  resolveSafePath,
} from './agent/permissions.js';
export type { CommandArg, CommandRule } from './agent/permissions.js';
export { workspaceTools } from './agent/tools.js';
export type { WorkspaceContext } from './agent/tools.js';
export { compactMessages, truncateMiddle } from './agent/truncate.js';
export { findSecrets, redactSecrets } from './security/secrets.js';
export { assertPushable, workBranch } from './scm/branch.js';
export { DiffGuardError, assertDiffAllowed } from './scm/guards.js';
export type { DiffPolicy } from './scm/guards.js';

export { renderStateMachine } from './orchestrator/render.js';
export { RUN_EVENTS, TRANSITIONS, findEdge } from './orchestrator/table.js';
export type { RunEventName, SideEffect, TransitionEdge } from './orchestrator/table.js';
export { applyFollowUp } from './orchestrator/follow-up.js';
export { applyRunEffects, driveRun } from './orchestrator/drive.js';
export type { DriveDeps } from './orchestrator/drive.js';
export { planTransition, transition } from './orchestrator/transition.js';
export type {
  PlannedTransition,
  TransitionEvent,
  TransitionResult,
  TransitionStore,
} from './orchestrator/transition.js';

export { sha256 } from './context/hash.js';
export { canonicalEvent, orderByPosition, payloadReason, payloadSpecs } from './context/events.js';
export {
  approvalAuthorizes,
  authorizedSpec,
  rejectedSpec,
  specWasApproved,
} from './context/approval.js';
export { PROMPT_VERSION, knowledgeVersion, stageAttempt } from './context/types.js';
export type { StageContext, ArtifactView, KnowledgeView } from './context/types.js';
export {
  assembleContext,
  createContextSnapshot,
  getPreviousAttemptSummary,
  getProjectKnowledge,
  retrieveArtifacts,
  validateContext,
} from './context/assemble.js';
export { openStage } from './context/open.js';
export {
  RUNTIME_KNOWLEDGE_SLUG,
  RUNTIME_QUESTIONS,
  hasRuntimeKnowledge,
  saveRuntimeKnowledge,
} from './context/runtime.js';
export type { OpenStageDeps, StageBlock } from './context/open.js';
export {
  buildBuildPrompt,
  buildPullRequestBody,
  buildSpecPrompt,
  buildTestPrompt,
  requirementIds,
  snapshotDescription,
} from './context/prompts.js';

export { classifyJiraEvent, WEBHOOK_KINDS } from './intake/classify.js';
export type { ClassifyInput, WebhookKind } from './intake/classify.js';
export { acceptWebhook } from './intake/accept.js';
export type { AcceptedWebhook } from './intake/accept.js';
export { signBody, verifySignature } from './intake/signature.js';
export { formatDoctor, runDoctor } from './doctor/doctor.js';
export type { DoctorCheck } from './doctor/doctor.js';
export {
  connectionsSchema,
  envSchema,
  operatorConfigSchema,
  operatorProjectSchema,
  projectSchema,
  projectsFileSchema,
} from './config/schema.js';
export type {
  ConnectionsFile,
  FactoryEnv,
  OperatorConfig,
  OperatorProject,
  ProjectConfig,
  ProjectsFile,
} from './config/schema.js';
export { RateLimiter } from './security/rate-limit.js';
export { escalateFailedRun, gateAction, processRunJob, sweepStuckRuns } from './worker/process.js';
export type { RunJobHandler } from './worker/process.js';
export { budgetFromProject, ensureTriggeredRun } from './worker/start.js';
export { prepareSandbox, sandboxEnv } from './sandbox/prepare.js';
