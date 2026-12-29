# Setup

The factory reads `.env` and `config/projects.yaml`. Blank values are placeholders. `factory doctor` exits non-zero and names the missing value. The API and the worker use the same checks and do not listen when a check fails.

1. Copy `.env.example` to `.env` and set the database URL, Redis URL, admin token (at least 16 characters), public base URL, Jira webhook secret, Jira bot email, API token, and account id, the Anthropic key, and the strong and cheap model ids.
2. Add those model ids to `config/pricing.yaml` with `input_per_million` and `output_per_million`. An unknown model fails closed.
3. Set `GITHUB_AUTH_MODE` to `pat` or `app`, and set only the credentials for that mode.
4. Replace the `PROJ` / `org/backend` example in `config/projects.yaml` with the real project. `gate_reminder_days` and `gate_stale_days` are required. The example uses 2 and 5. After the API is up, the Turbine Setup page can save a separate Jira site, board, GitHub repository, and credentials for each project.
5. Point `DATABASE_URL` and `REDIS_URL` at Postgres and Redis. `docker compose up -d` starts the factory image and expects those URLs in `.env`.
6. Run `pnpm exec factory doctor`. Fix every `FAIL` line before starting the API or worker.
7. Point the Jira and GitHub webhooks at `PUBLIC_BASE_URL`. On a laptop, open a tunnel to the API port. This repo does not ship Kubernetes manifests.

`pnpm --filter @factory/api start` and `pnpm --filter @factory/worker start` are the two processes. The model key stays in the worker environment and is not passed into the sandbox.
