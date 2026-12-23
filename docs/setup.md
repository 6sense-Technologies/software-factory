# Setup

The factory reads `.env` and `config/projects.yaml`. Blank values are placeholders. `factory doctor` exits non-zero and names the missing value. The API and the worker use the same checks and do not listen when a check fails.

1. Copy `.env.example` to `.env` and set the database URL, Redis URL, admin token (at least 16 characters), public base URL, Jira webhook secret, Jira bot email, API token, and account id. Set `LLM_PROVIDER` to `openai` or `anthropic`, the matching API key, and the strong and cheap model ids.
2. Add those model ids to `config/pricing.yaml` with `input_per_million` and `output_per_million`. An unknown model fails closed.
3. Set `GITHUB_AUTH_MODE` to `pat` or `app`, and set only the credentials for that mode.
4. Replace the `PROJ` / `org/backend` example in `config/projects.yaml` with the real project. `gate_reminder_days` and `gate_stale_days` are required. The example uses 2 and 5.
5. Point `DATABASE_URL` and `REDIS_URL` at Postgres and Redis. `docker compose -f docker-compose.dev.yml up -d` starts local Postgres and Redis. `docker compose up -d` starts the factory image and expects those URLs in `.env`.
6. Run `pnpm db:migrate`, then `pnpm exec factory doctor`. Fix every `FAIL` line before starting the API or worker.
7. Point the Jira and GitHub webhooks at `PUBLIC_BASE_URL`. On a laptop, open a tunnel to the API port. This repo does not ship Kubernetes manifests.

`pnpm --filter @factory/api start` and `pnpm --filter @factory/worker start` are the two processes. The model key stays in the worker environment and is not passed into the sandbox.

The operator console lives in `apps/web`. Build it with `pnpm --filter @factory/web build`; the API then serves that build at `/`. For local UI work, start the API and run `pnpm --filter @factory/web dev`, then open `http://127.0.0.1:5173` and sign in with `ADMIN_API_TOKEN`. `pnpm --filter @factory/api demo` starts an in-memory API with sample runs and the token `demo-admin-token`.

## Docker deployment

`docker compose up -d` starts the API and the worker from `ghcr.io/${GHCR_USER}/${GHCR_REPO}:${IMAGE_TAG}`. Compose reads `.env` and publishes the API on `127.0.0.1:${HOST_PORT}`. The worker uses the host Podman socket at `PODMAN_SOCKET`.

## Render

`render.yaml` creates Postgres, Redis, the API, and the worker. Render has no Podman socket, so a run can accept a Jira webhook and write a spec, and it fails when it reaches the build sandbox.

Push this repo to GitHub. In the Render dashboard choose **New → Blueprint**, select the repo, and fill every value marked sync. Set `PUBLIC_BASE_URL` to the API's `https://` address. Copy the generated `JIRA_WEBHOOK_SECRET` into the Jira webhook at `https://6sensehq-factory.atlassian.net/plugins/servlet/webhooks`. The webhook URL is `PUBLIC_BASE_URL` plus `/webhooks/jira`.

Commit the real project key in `config/projects.yaml` before the first deploy. The image bakes that file in. The API and the worker apply database migrations when they start.
