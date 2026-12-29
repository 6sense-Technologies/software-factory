export interface CanonicalEvent {
  eventType: string;
  stage: string;
}

const CANONICAL: Readonly<Record<string, CanonicalEvent>> = {
  run_created: { eventType: 'RUN_CREATED', stage: 'RECEIVED' },
  start: { eventType: 'STAGE_ENTERED', stage: 'INPUT_CHECK' },
  input_sufficient: { eventType: 'INPUT_VALIDATED', stage: 'INPUT_CHECK' },
  input_insufficient: { eventType: 'INPUT_REJECTED', stage: 'INPUT_CHECK' },
  high_risk: { eventType: 'RUN_ESCALATED', stage: 'INPUT_CHECK' },
  info_provided: { eventType: 'INPUT_UPDATED', stage: 'INPUT_CHECK' },
  questions_open: { eventType: 'QUESTIONS_OPEN', stage: 'BUILD_RUNNING' },
  spec_ready: { eventType: 'SPEC_GENERATED', stage: 'SPEC_RUNNING' },
  spec_approved: { eventType: 'SPEC_APPROVED', stage: 'AWAITING_SPEC_APPROVAL' },
  spec_rejected: { eventType: 'SPEC_REJECTED', stage: 'AWAITING_SPEC_APPROVAL' },
  approval_invalidated: { eventType: 'SPEC_APPROVAL_INVALIDATED', stage: 'BUILD_RUNNING' },
  build_done: { eventType: 'BUILD_COMPLETED', stage: 'BUILD_RUNNING' },
  tests_passed: { eventType: 'TEST_COMPLETED', stage: 'TEST_RUNNING' },
  tests_failed: { eventType: 'TEST_FAILED', stage: 'TEST_RUNNING' },
  spec_issue: { eventType: 'TEST_FAILED', stage: 'TEST_RUNNING' },
  ci_passed: { eventType: 'CI_COMPLETED', stage: 'CI_RUNNING' },
  ci_failed: { eventType: 'CI_FAILED', stage: 'CI_RUNNING' },
  retries_exhausted: { eventType: 'RUN_ESCALATED', stage: 'RETRY' },
  pr_opened: { eventType: 'PR_CREATED', stage: 'PR_OPENING' },
  merged: { eventType: 'RUN_COMPLETED', stage: 'AWAITING_MERGE' },
  change_requested: { eventType: 'CHANGE_REQUESTED', stage: 'AWAITING_MERGE' },
  change_conflicts: { eventType: 'CHANGE_CONFLICTS', stage: 'AWAITING_MERGE' },
  pr_closed: { eventType: 'PR_CLOSED', stage: 'AWAITING_MERGE' },
  cancel: { eventType: 'RUN_CANCELLED', stage: 'RUN' },
  fail: { eventType: 'RUN_FAILED', stage: 'RUN' },
  escalate: { eventType: 'RUN_ESCALATED', stage: 'RUN' },
  retry: { eventType: 'RUN_RETRIED', stage: 'NEEDS_HUMAN' },
  mark_stale: { eventType: 'RUN_STALE', stage: 'GATE' },
  resume: { eventType: 'RUN_RESUMED', stage: 'STALE' },
  lock_expired: { eventType: 'LOCK_EXPIRED', stage: 'RUNNING' },
  reminder_sent: { eventType: 'REMINDER_SENT', stage: 'GATE' },
  stage_started: { eventType: 'STAGE_STARTED', stage: 'RUNNING' },
};

export function canonicalEvent(kind: string, payload?: unknown): CanonicalEvent {
  if (kind === 'pr_opened' && payloadRecord(payload).created === false) {
    return { eventType: 'PR_UPDATED', stage: 'PR_OPENING' };
  }
  return CANONICAL[kind] ?? { eventType: kind.toUpperCase(), stage: 'RUN' };
}

export function payloadRecord(payload: unknown): Record<string, unknown> {
  if (typeof payload === 'object' && payload !== null && !Array.isArray(payload)) {
    return payload as Record<string, unknown>;
  }
  return {};
}

export function payloadReason(payload: unknown): string | null {
  const reason = payloadRecord(payload).reason;
  return typeof reason === 'string' && reason.trim().length > 0 ? reason : null;
}

export interface SpecPointer {
  version: number;
  sha256: string;
}

export function payloadSpecs(payload: unknown): SpecPointer[] {
  const artifacts = payloadRecord(payload).artifacts;
  if (!Array.isArray(artifacts)) return [];
  const pointers: SpecPointer[] = [];
  for (const item of artifacts) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (record.kind !== 'spec') continue;
    if (typeof record.version !== 'number' || typeof record.sha256 !== 'string') continue;
    pointers.push({ version: record.version, sha256: record.sha256 });
  }
  return pointers;
}

export function orderByPosition<T extends { position: number }>(events: readonly T[]): T[] {
  return [...events].sort((left, right) => left.position - right.position);
}
