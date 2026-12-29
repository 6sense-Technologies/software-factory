# Run state machine

Generated from `packages/core/src/orchestrator/table.ts`. Do not edit by hand.

```mermaid
stateDiagram-v2
  RECEIVED --> INPUT_CHECK: start
  INPUT_CHECK --> SPEC_RUNNING: input_sufficient
  INPUT_CHECK --> NEEDS_INFO: input_insufficient
  INPUT_CHECK --> NEEDS_HUMAN: high_risk
  NEEDS_INFO --> ChosenTarget: info_provided (target)
  SPEC_RUNNING --> AWAITING_SPEC_APPROVAL: spec_ready
  AWAITING_SPEC_APPROVAL --> BUILD_RUNNING: spec_approved
  AWAITING_SPEC_APPROVAL --> SPEC_RUNNING: spec_rejected
  AWAITING_SPEC_APPROVAL --> STALE: mark_stale
  AWAITING_SPEC_APPROVAL --> AWAITING_SPEC_APPROVAL: reminder_sent
  BUILD_RUNNING --> TEST_RUNNING: build_done
  BUILD_RUNNING --> NEEDS_INFO: questions_open
  BUILD_RUNNING --> AWAITING_SPEC_APPROVAL: approval_invalidated
  TEST_RUNNING --> CI_RUNNING: tests_passed
  TEST_RUNNING --> BUILD_RUNNING: tests_failed
  TEST_RUNNING --> AWAITING_SPEC_APPROVAL: spec_issue
  TEST_RUNNING --> NEEDS_HUMAN: retries_exhausted
  CI_RUNNING --> PR_OPENING: ci_passed
  CI_RUNNING --> BUILD_RUNNING: ci_failed
  CI_RUNNING --> NEEDS_HUMAN: retries_exhausted
  PR_OPENING --> AWAITING_MERGE: pr_opened
  AWAITING_MERGE --> DONE: merged
  AWAITING_MERGE --> BUILD_RUNNING: change_requested
  AWAITING_MERGE --> SPEC_RUNNING: change_conflicts
  AWAITING_MERGE --> CLOSED: pr_closed
  AWAITING_MERGE --> STALE: mark_stale
  AWAITING_MERGE --> AWAITING_MERGE: reminder_sent
  NEEDS_HUMAN --> ChosenTarget: retry (target)
  STALE --> ChosenTarget: resume (target)
  AnyRunning --> AnyRunning: lock_expired
  AnyNonTerminal --> CANCELLED: cancel
  AnyNonTerminal --> FAILED: fail
  AnyNonTerminal --> NEEDS_HUMAN: escalate
```

## Edges

- `RECEIVED`
- `INPUT_CHECK`
- `NEEDS_INFO`
- `SPEC_RUNNING`
- `AWAITING_SPEC_APPROVAL`
- `BUILD_RUNNING`
- `TEST_RUNNING`
- `CI_RUNNING`
- `PR_OPENING`
- `AWAITING_MERGE`
- `DONE`
- `CLOSED`
- `CANCELLED`
- `NEEDS_HUMAN`
- `FAILED`
- `STALE`

- `RECEIVED` + `start` → INPUT_CHECK (no side effects)
- `INPUT_CHECK` + `input_sufficient` → SPEC_RUNNING (no side effects)
- `INPUT_CHECK` + `input_insufficient` → NEEDS_INFO (comment:needs_info)
- `INPUT_CHECK` + `high_risk` → NEEDS_HUMAN (comment:needs_human, jira:needs_human)
- `NEEDS_INFO` + `info_provided` → one of INPUT_CHECK, BUILD_RUNNING (no side effects)
- `SPEC_RUNNING` + `spec_ready` → AWAITING_SPEC_APPROVAL (comment:spec_ready, jira:spec_review)
- `AWAITING_SPEC_APPROVAL` + `spec_approved` → BUILD_RUNNING (comment:spec_approved)
- `AWAITING_SPEC_APPROVAL` + `spec_rejected` → SPEC_RUNNING (comment:spec_rejected)
- `AWAITING_SPEC_APPROVAL` + `mark_stale` → STALE (comment:stale)
- `AWAITING_SPEC_APPROVAL` + `reminder_sent` → same state (comment:reminder)
- `BUILD_RUNNING` + `build_done` → TEST_RUNNING (no side effects)
- `BUILD_RUNNING` + `questions_open` → NEEDS_INFO (comment:needs_info)
- `BUILD_RUNNING` + `approval_invalidated` → AWAITING_SPEC_APPROVAL (comment:approval_invalidated)
- `TEST_RUNNING` + `tests_passed` → CI_RUNNING (no side effects)
- `TEST_RUNNING` + `tests_failed` → BUILD_RUNNING (no side effects)
- `TEST_RUNNING` + `spec_issue` → AWAITING_SPEC_APPROVAL (comment:spec_issue)
- `TEST_RUNNING` + `retries_exhausted` → NEEDS_HUMAN (comment:needs_human, jira:needs_human)
- `CI_RUNNING` + `ci_passed` → PR_OPENING (no side effects)
- `CI_RUNNING` + `ci_failed` → BUILD_RUNNING (no side effects)
- `CI_RUNNING` + `retries_exhausted` → NEEDS_HUMAN (comment:needs_human, jira:needs_human)
- `PR_OPENING` + `pr_opened` → AWAITING_MERGE (comment:pr_opened, jira:in_review)
- `AWAITING_MERGE` + `merged` → DONE (comment:merged)
- `AWAITING_MERGE` + `change_requested` → BUILD_RUNNING (comment:change_requested)
- `AWAITING_MERGE` + `change_conflicts` → SPEC_RUNNING (comment:change_conflicts)
- `AWAITING_MERGE` + `pr_closed` → CLOSED (comment:pr_closed)
- `AWAITING_MERGE` + `mark_stale` → STALE (comment:stale)
- `AWAITING_MERGE` + `reminder_sent` → same state (comment:reminder)
- `NEEDS_HUMAN` + `retry` → one of RECEIVED, INPUT_CHECK, SPEC_RUNNING, BUILD_RUNNING, TEST_RUNNING, CI_RUNNING, PR_OPENING (no side effects)
- `STALE` + `resume` → one of INPUT_CHECK, AWAITING_SPEC_APPROVAL, AWAITING_MERGE (no side effects)
- `RUNNING` + `lock_expired` → same state (enqueue:run.resume)
- `*` + `cancel` → CANCELLED (comment:cancelled)
- `*` + `fail` → FAILED (comment:failed)
- `*` + `escalate` → NEEDS_HUMAN (comment:needs_human, jira:needs_human)
