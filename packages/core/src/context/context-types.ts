import type { ArtifactKind, RunState } from '../domain/states.js';
import type { Run } from '../domain/types.js';

export const PROMPT_VERSION = '2026-12-23.1';

export type ContextRole = 'received' | 'produced' | 'referenced';
export type RetrievalMode = 'embedding' | 'lexical';

export interface ArtifactView {
  id: string;
  issueId: string;
  runId: string;
  kind: ArtifactKind;
  version: number;
  sha256: string;
  storagePath: string;
}

export interface TextArtifact {
  ref: ArtifactView;
  text: string;
}

export interface ApprovalView {
  id: string;
  decision: 'approved' | 'rejected';
  specVersion: number | null;
  specSha256: string | null;
  actor: string;
  comment: string;
  createdAt: string;
  externalEventId: string | null;
}

export interface KnowledgeView {
  id: string;
  projectKey: string;
  slug: string;
  version: number;
  title: string;
  source: string;
  contentSha256: string;
  content: string;
}

export interface ContextItemRef {
  id: string;
  kind: string;
  version: number;
  sha256: string;
  provenance: string;
}

export interface ContextItem extends ContextItemRef {
  role: ContextRole;
  text: string;
  required: boolean;
  score: number;
  truncated: boolean;
  artifact?: TextArtifact;
  knowledge?: KnowledgeView;
}

export interface DiscoveryReference {
  kind: string;
  version: number;
  sha256: string;
}

export interface DiscoveryRecord {
  stage: string;
  attempt: number;
  findings: string[];
  decisions: string[];
  references: DiscoveryReference[];
}

export interface StageContext {
  runId: string;
  issueId: string;
  issueKey: string;
  projectKey: string;
  parentRunId: string | null;
  stage: RunState;
  attempt: number;
  inputSnapshot: TextArtifact | null;
  inputReport: TextArtifact | null;
  spec: TextArtifact | null;
  approval: ApprovalView | null;
  rejectedSpec: TextArtifact | null;
  rejectionComment: string | null;
  repository: {
    repo: string | null;
    baseBranch: string | null;
    workBranch: string | null;
    commit: string | null;
  };
  knowledge: KnowledgeView[];
  knowledgeVersion: string;
  artifacts: ArtifactView[];
  previousAttemptSummary: string | null;
  changeRequest: string | null;
  testReport: TextArtifact | null;
  diff: TextArtifact | null;
  buildSummary: TextArtifact | null;
  ciReport: TextArtifact | null;
  promptVersion: string;
  model: string;
  items: ContextItem[];
  omitted: ContextItemRef[];
  contextSha256: string;
  tokenEstimate: number;
  budget: number;
  retrievalMode: RetrievalMode;
}

export type AssembledContext = StageContext;

export function stageAttempt(run: Run): number {
  switch (run.state) {
    case 'INPUT_CHECK':
      return (run.attemptCounts.input ?? 0) + 1;
    case 'SPEC_RUNNING':
      return (run.attemptCounts.spec ?? 0) + 1;
    case 'BUILD_RUNNING':
      return (run.attemptCounts.buildGeneration ?? 0) + 1;
    case 'TEST_RUNNING':
    case 'CI_RUNNING':
    case 'PR_OPENING':
      return Math.max(1, run.attemptCounts.buildGeneration ?? 1);
    default:
      return 1;
  }
}

export function knowledgeVersion(items: readonly KnowledgeView[]): string {
  return [...items]
    .sort((left, right) => left.slug.localeCompare(right.slug))
    .map((item) => `${item.slug}@${item.version}:${item.contentSha256.slice(0, 12)}`)
    .join(',');
}

export function contextBudgetFor(stage: RunState): number {
  if (stage === 'SPEC_RUNNING' || stage === 'BUILD_RUNNING') return 6_000;
  if (stage === 'TEST_RUNNING' || stage === 'CI_RUNNING' || stage === 'PR_OPENING') return 4_000;
  return 2_000;
}
