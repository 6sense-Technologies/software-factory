const TOKEN_KEY = 'factory.adminToken';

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

export type RunState = (typeof RUN_STATES)[number];

export const PIPELINE: RunState[] = [
  'RECEIVED',
  'INPUT_CHECK',
  'SPEC_RUNNING',
  'AWAITING_SPEC_APPROVAL',
  'BUILD_RUNNING',
  'TEST_RUNNING',
  'CI_RUNNING',
  'PR_OPENING',
  'AWAITING_MERGE',
  'DONE',
];

export interface IssueSummary {
  id: string;
  jiraKey: string;
  jiraProject: string;
  repo: string | null;
  prUrl: string | null;
  prNumber: number | null;
  status: string;
  workBranch: string | null;
  baseBranch: string | null;
}

export interface RunSummary {
  id: string;
  issueId: string;
  parentRunId: string | null;
  type: string;
  state: RunState;
  stateReason: string | null;
  attemptCounts: Record<string, number>;
  budgetLimits: {
    maxCostUsd: number;
    maxTokens: number;
    maxStageWallMs: number;
    maxAttempts: number;
  };
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  startedAt: string | null;
  finishedAt: string | null;
  lockedBy: string | null;
  lockExpiresAt: string | null;
  cancelRequested: boolean;
  createdAt: string;
  updatedAt: string;
  issue: IssueSummary | null;
}

export interface Overview {
  counts: Record<string, number>;
  running: number;
  waiting: number;
  attention: number;
  costUsd: number;
  total: number;
  runs: RunSummary[];
}

export interface RunEvent {
  id: string;
  kind: string;
  eventType: string | null;
  stage: string | null;
  position: number;
  fromState: string | null;
  toState: string | null;
  payload: unknown;
  actor: string;
  createdAt: string;
}

export interface Artifact {
  id: string;
  kind: string;
  version: number;
  sha256: string;
  sizeBytes: number;
  createdAt: string;
}

export interface Feedback {
  id: string;
  gate: string;
  decision: string;
  comment: string;
  actor: string;
  specVersion: number | null;
  createdAt: string;
}

export interface Snapshot {
  id: string;
  stage: string;
  attempt: number;
  promptVersion: string;
  model: string | null;
  specVersion: number | null;
  createdAt: string;
}

export interface RunDetail {
  run: Omit<RunSummary, 'issue'>;
  issue: {
    id: string;
    jiraKey: string;
    jiraProject: string;
    repo: string | null;
    baseBranch: string | null;
    workBranch: string | null;
    prUrl: string | null;
    prNumber: number | null;
    currentSpecVersion: number;
    status: string;
  } | null;
  events: RunEvent[];
  artifacts: Artifact[];
  feedback: Feedback[];
  snapshots: Snapshot[];
  siblings: Array<Omit<RunSummary, 'issue'>>;
}

export interface ProjectsFile {
  projects: Record<
    string,
    {
      repos: Array<{
        repo: string;
        base_branch: string;
        test_command: string;
        sandbox_image: string;
        allowed_paths: string[];
        forbidden_paths: string[];
      }>;
      trigger: { label: string; ready_status: string };
      limits: Record<string, number>;
      statuses: Record<string, string>;
      high_risk_areas: string[];
    }
  >;
}

export function readToken(): string {
  return sessionStorage.getItem(TOKEN_KEY) ?? '';
}

export function writeToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = readToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const response = await fetch(path, { ...init, headers });
  if (response.status === 401) {
    clearToken();
    throw new ApiError(401, 'unauthorized');
  }
  if (!response.ok) {
    throw new ApiError(response.status, (await response.text()) || response.statusText);
  }
  return response;
}

export async function getHealth(): Promise<string> {
  const response = await fetch('/healthz');
  if (!response.ok) throw new ApiError(response.status, 'health check failed');
  return response.text();
}

export async function getOverview(): Promise<Overview> {
  return (await request('/overview')).json() as Promise<Overview>;
}

export async function getRun(id: string): Promise<RunDetail> {
  return (await request(`/runs/${id}`)).json() as Promise<RunDetail>;
}

export async function getArtifact(
  runId: string,
  artifactId: string,
): Promise<{ artifact: Artifact; content: string }> {
  return (await request(`/runs/${runId}/artifacts/${artifactId}`)).json() as Promise<{
    artifact: Artifact;
    content: string;
  }>;
}

export async function getProjects(): Promise<ProjectsFile> {
  return (await request('/projects')).json() as Promise<ProjectsFile>;
}

export async function getMetrics(): Promise<string> {
  return (await request('/metrics')).text();
}

export async function cancelRun(id: string): Promise<void> {
  await request(`/runs/${id}/cancel`, { method: 'POST' });
}

export async function resumeRun(id: string): Promise<void> {
  await request(`/runs/${id}/resume`, { method: 'POST' });
}

export function stateTone(state: string): 'run' | 'wait' | 'bad' | 'ok' | 'idle' {
  if (state === 'DONE' || state === 'CLOSED') return 'ok';
  if (state === 'FAILED' || state === 'CANCELLED' || state === 'NEEDS_HUMAN') return 'bad';
  if (
    state === 'AWAITING_SPEC_APPROVAL' ||
    state === 'AWAITING_MERGE' ||
    state === 'NEEDS_INFO' ||
    state === 'STALE'
  ) {
    return 'wait';
  }
  if (
    state.endsWith('_RUNNING') ||
    state === 'RECEIVED' ||
    state === 'INPUT_CHECK' ||
    state === 'PR_OPENING'
  ) {
    return 'run';
  }
  return 'idle';
}

export function formatCost(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function formatWhen(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleString();
}
