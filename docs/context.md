# Run context

This document records the context-flow audit and the stage context that now sits on top of the existing run state machine.

## What the code did

Jira webhooks are verified with HMAC SHA-256, stored once on `(source, external_event_id)`, and enqueued. The worker locks one active run per issue and calls `driveRun`. `transition` is the only state change, and it inserts `run_events` in the same transaction. Artifacts already had kind, version, sha256, and a filesystem path. `feedback` stored a gate and a decision, without a specification version or hash. Project config carried risk areas, path rules, and budgets. The sandbox stayed network-none, with a read-only root, path checks, and secret redaction.

The model did not see that stored history.

| Stage        | What the model received                            |
| ------------ | -------------------------------------------------- |
| Input check  | Live Jira summary and description                  |
| Spec         | Live description, plus validator errors on a retry |
| Build        | The words "see artifact"                           |
| Test         | Live Jira description                              |
| Pull request | A fixed template                                   |

`prompts/*.md` was not loaded. Saved specs, diffs, and test reports were not read back. Jira comments were fetched and then ignored. `parentRunId` was stored and then ignored. A restarted build called the model again with the same empty task. Approval was a state transition, so any later specification version would still have been built after `spec_approved`.

## What it does now

`openStage(run)` runs before every stage:

1. Seal a rejection or an approval from the append-only event history when the hashes match.
2. `assembleContext` loads this run's artifact rows and this project's knowledge. It does not load a parent run's artifacts.
3. `validateContext` refuses a build, test, CI, or pull request whose latest spec hash is not the approved hash.
4. `createContextSnapshot` inserts one immutable row per run, stage, and attempt.
5. The stage prompt is built from that context. Jira text, knowledge, diffs, and failure notes are wrapped as untrusted data.

The approved specification is the implementation source of truth. Build also refuses to continue when the live Jira description differs from the input snapshot taken at validation.

```mermaid
flowchart TD
  webhook[Webhook] --> run[Run row]
  run --> open[openStage]
  open --> events[run_events]
  open --> artifacts[Artifact metadata]
  open --> files[Artifact bytes]
  open --> knowledge[Project knowledge]
  open --> snap[context_snapshots]
  open --> prompt[Stage prompt]
  prompt --> model[Model]
  model --> files
  model --> transition[transition plus run_events]
```

## Tables

Existing tables were extended instead of duplicated.

| Requested record  | Where it lives                                                                |
| ----------------- | ----------------------------------------------------------------------------- |
| Execution history | `run_events`, now with `event_type`, `stage`, and monotonic `position`        |
| Artifacts         | `artifacts` plus the filesystem store. New kinds: `input_report`, `ci_report` |
| Approvals         | `feedback.spec_version`, `feedback.spec_sha256`, `feedback.external_event_id` |
| Stage attempts    | `context_snapshots`, one immutable row per run, stage, and attempt            |
| Project knowledge | `project_knowledge` and `project_knowledge_versions`                          |

`run_events.position` is the order used to decide which specification an approval covers. A `spec_approved` event authorizes the spec hash recorded on the preceding `spec_ready` event. A newer spec artifact without its own ready-and-approved pair does not inherit that approval.

Migration: `packages/adapters/drizzle/0001_context.sql`.

Project knowledge content is capped at 20,000 characters and stored in Postgres. There is no vector index. A new version is inserted when the content hash changes. The same hash is not written again.

## Stage inputs

Input check stores an `srs` snapshot of the Jira title, description, and comments, plus an `input_report` JSON document: summary, description, repository, missing questions, and risk. A title alone is enough to continue to the spec. The first run for a project asks for stack, database, services, and versions when that runtime knowledge is missing. The answer is saved as project knowledge and reused on later stages.

Spec reads that snapshot, the validation report, this project's knowledge, and the previous rejected spec plus its comment when this attempt is a revision. The cheap model writes `core/write-specification` JSON. The worker validates that JSON and stores the rendered markdown specification used by approval, build, and test.

Build reads the input snapshot, the approved spec and its sha256, knowledge, the previous test or CI failure, and a human change-request comment when one was recorded. It does not read another ticket.

Test reads the approved spec, the requirement ids, the diff, the build summary, and the previous failure when this attempt is a retry.

The pull request body is assembled in the worker, outside the sandbox, from the approved spec hash, requirement ids, test report, CI report, and commit SHA. No model writes that body.

## Security

Retrieved Jira text, knowledge, diffs, and tool output stay inside `<untrusted>` blocks. They do not replace the system prompt. Knowledge queries are filtered by `jira_project`. Artifact reads are filtered by `run_id`, and a row whose issue does not match the run is rejected. Webhook signatures, the one-active-run index, budgets, path guards, secret redaction, and the Docker network-none sandbox are unchanged.

State and its `run_events` row still commit together. Jira comments still run after that commit. A second outbox table was not added: the webhook job is already recorded before the worker runs, and a redelivery is ignored. Restart safety for context is the unique snapshot row and the deduped start event, not a new queue.

## Limits

- The sandbox is still created again for each build, test, and CI stage from the configured base branch. The durable handoff between those stages is the artifact store and the prompt, not the previous container filesystem.
- A worker crash re-runs the agent for the current stage. The snapshot and start event are kept. An artifact whose version and hash already exist is reused. Different bytes for the same version are stored as the next version and are not treated as approved.
- A later run stores `parentRunId` and does not load the parent transcript.
- Jira comments other than the recorded rejection or change request are not copied into the prompt.
- `prompts/*/system.md` is the system template when the process can read it. `PROMPT_VERSION` in `packages/core/src/context/types.ts` is the version stored on the snapshot. Saving the template does not make model output deterministic.
- Knowledge is the latest version of each slug for one project. It is not ranked by similarity.
