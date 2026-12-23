# Architecture

Jira webhooks enter `apps/api`. The API checks the signature, records the event once, and enqueues a job. `apps/worker` takes a per-issue lock and calls `driveRun` in `@factory/core`. Core talks to Jira, GitHub, the model, and the sandbox only through ports. `packages/adapters` supplies the real clients and the in-memory fakes used by tests. `apps/web` is the operator console: it signs in with the admin token and reads runs, artifacts, and project config from the API.

```mermaid
flowchart LR
  jira[Jira] --> api[apps/api]
  api --> redis[Redis_BullMQ]
  api --> pg[Postgres]
  redis --> worker[apps/worker]
  worker --> pg
  worker --> core[packages/core]
  worker --> adapters[packages/adapters]
  core --> adapters
```

`transition(run, event)` is the only state change. It writes the run and a `run_events` row in one transaction. Side effects run after commit. One issue can have one run that is not `DONE`, `CLOSED`, `CANCELLED`, or `FAILED`. `STALE` stays in that active set so a later Jira event can resume it.

Each stage calls `openStage` before it calls the model. The context manager loads persistent sources, the assembler selects a bounded set of relevant items, and the snapshot records the context hash, provenance, and omitted items. After spec, build, test, and CI, the stage writes a `discovery` artifact for later stages. The model does not receive another ticket's artifacts, another project's knowledge, or a prior agent transcript. See `docs/context.md`.
