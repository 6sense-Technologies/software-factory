# Runbook

Logs include `runId`, `issueKey`, and `stage`. Metrics are on `GET /metrics`. `GET /healthz` is open. `/metrics`, `/runs`, `/overview`, `/projects`, and `/issues/:key` require `Authorization: Bearer $ADMIN_API_TOKEN`.

The operator console is the same origin as the API after `pnpm --filter @factory/web build`. Sign in with the admin token. The floor lists runs, a run page shows events, artifacts, feedback, and context snapshots, and Resume / Request cancel call the admin routes.

`GET /runs` without `issue` returns every run with its issue key. `GET /runs?issue=PROJ-1` still returns the runs for that issue. `GET /runs/:id` returns the run, issue, events, artifacts, feedback, and snapshots. `GET /runs/:id/artifacts/:artifactId` returns the artifact text.

A run stuck in a `*_RUNNING` state with an expired lock is queued again by the sweeper. `POST /runs/:id/resume` does the same for one run. `POST /runs/:id/cancel` sets the cancel flag; the worker stops at the next loop and moves the run to `CANCELLED`.

`SIGTERM` aborts the worker signal, asks the active run to cancel, and closes the BullMQ worker after the current lock is released. A job that throws stays in Redis until BullMQ retries it. The run state in Postgres is the checkpoint: the next delivery calls `driveRun` again from that state.

Gate reminders use `gate_reminder_days`. After `gate_stale_days` the run becomes `STALE`. `STALE` is still the active run and does not approve anything by itself. A later human event can resume it.

A restarted worker reads the run state and rebuilds the stage context from artifacts. Context snapshots and `BUILD_STARTED` / `TEST_STARTED` events are not inserted again for the same attempt. A build still does not start unless `feedback` has an approval whose specification version and sha256 match the latest `spec` artifact. Project knowledge is read with `listProjectKnowledge(projectKey)` and is not shared across Jira projects.

If doctor fails after a config change, the process exits before it listens. Read the `FAIL` line, set the value, and start again.
