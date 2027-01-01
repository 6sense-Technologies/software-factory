# Deploy software-factory

This is the production path. Jenkins builds one image, pushes it to GHCR, and starts the API and worker with `docker-compose.yml` on the VPS. Postgres and Redis stay outside that compose file. The worker talks to the host Docker socket and runs each build in the sandbox image `factory-sandbox:node22`.

`docker-compose.dev.yml` is only for a laptop Postgres and Redis. Do not copy it to the VPS.

## What runs where

| Piece         | Where it runs                       | Notes                                                                                                                    |
| ------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| API           | Container `{CONTAINER_NAME}-api`    | Listens on `3000` inside the container. Compose publishes `127.0.0.1:{HOST_PORT}`. Runs Drizzle migrations, then starts. |
| Worker        | Container `{CONTAINER_NAME}-worker` | Starts after the API is healthy. Needs the host Docker socket, artifact volume, and workspace volume.                    |
| Postgres      | Host or managed database            | `DATABASE_URL` must be reachable from the container. Use `host.docker.internal` when the database is on the same VPS.    |
| Redis         | Host or managed Redis               | Same reachability rule as Postgres. BullMQ uses this URL.                                                                |
| Docker        | VPS host                            | Worker mounts `${DOCKER_SOCKET}` at `/var/run/docker.sock`.                                                              |
| Sandbox image | VPS host Docker store               | Tag `factory-sandbox:node22`. Jenkins builds this image when it is missing or the Containerfile hash changes.            |
| HTTPS proxy   | VPS host                            | Terminates TLS for `PUBLIC_BASE_URL` and forwards to `127.0.0.1:{HOST_PORT}`.                                            |

Jenkins deploys `main` and `master` to production, and `test` to preview.

| Branch             | Infisical environment | Directory on the VPS      |
| ------------------ | --------------------- | ------------------------- |
| `test`             | `dev`                 | `~/software-factory-test` |
| `main` or `master` | `prod`                | `~/software-factory-prod` |

The VPS SSH target in `Jenkinsfile` is `jenkins-deploy@95.216.144.222`.

## Before the first deploy

Complete every item in this section once. Later deploys reuse the same host, secrets, and images.

### 1. Fill the public URLs in Jenkinsfile

Open `Jenkinsfile` and set both values before the first deployable build:

```
DEPLOY_URL_PROD = 'https://factory.example.com'
DEPLOY_URL_TEST = 'https://factory-test.example.com'
```

Use the HTTPS URLs that Jira and GitHub will call. Jenkins stops the deploy if either value is empty. After you change these URLs, commit and push that change on the branch you intend to deploy.

### 2. Prepare the VPS

On `95.216.144.222`:

1. Install Docker Engine with the Compose plugin.
2. Create the deploy user `jenkins-deploy` and install the Jenkins SSH public key for credential `ssh-6sensehq`.
3. Give `jenkins-deploy` permission to run `docker compose`, pull from GHCR, and use the Docker socket. Add passwordless sudo for `apt-get` and `systemctl` only if Docker still needs to be installed or started.
4. Jenkins runs `scripts/bootstrap-vps.sh` on every deploy. That script installs Docker if needed, starts `docker.service` when `/var/run/docker.sock` is missing, and builds `factory-sandbox:node22` when the image is missing or `images/sandbox/Containerfile` changed. Jenkins writes `DOCKER_SOCKET=/var/run/docker.sock`.
5. Allow the worker container to use that socket. The compose file mounts it read-write into the worker.
6. Open outbound HTTPS from the VPS to GitHub, Jira, GHCR, and the model provider.
7. Keep inbound `3000` closed on the public interface. Only the local HTTPS proxy should reach `127.0.0.1:{HOST_PORT}`.

### 3. Create Postgres and Redis

1. Create a Postgres 16 database and user for the factory. Enable network access from the Docker bridge. `gen_random_uuid()` is used by the schema, so use Postgres 13 or newer.
2. Create a Redis 7 instance for BullMQ.
3. Build connection URLs that the factory container can reach. Jenkins rejects a URL that contains `localhost` or `127.0.0.1`.

Example when both services run on the same VPS:

```
DATABASE_URL=postgres://factory:PASSWORD@host.docker.internal:5432/factory
REDIS_URL=redis://host.docker.internal:6379
```

Use separate databases and Redis instances for preview and production.

The API container runs migrations on every start from `packages/adapters/drizzle`. You do not run a separate migrate job.

### 4. Sandbox image on the VPS

The worker starts sandbox containers from the host Docker store. Jenkins copies `images/sandbox/Containerfile` and builds `factory-sandbox:node22` during deploy when the image is missing or the Containerfile hash changed. `config/projects.yaml` must keep `sandbox_image: factory-sandbox:node22` unless you also change this tag on the host.

### 5. Put application config in git

`config/projects.yaml` and `config/pricing.yaml` are copied into the image at build time. A config change needs a new image and a new Jenkins deploy.

1. Replace the `PROJ` / `org/backend` example in `config/projects.yaml` with the real Jira project key and GitHub `owner/repo`.
2. Set `base_branch`, `test_command`, `lint_command`, `typecheck_command`, `allowed_paths`, and `forbidden_paths` for that repository.
3. Put the Jira account ids that may start a run in `allowed_requesters`.
4. Keep `gate_reminder_days` and `gate_stale_days`. The example uses `2` and `5`.
5. Match Jira workflow names to `trigger.ready_status` and `statuses.*`. The example trigger is label `factory` or status `Ready for Factory`.
6. Add every model id you will set in `LLM_MODEL_STRONG` and `LLM_MODEL_CHEAP` to `config/pricing.yaml` with the rates you pay. An unknown model fails closed.
7. Protect `base_branch` on GitHub. The factory bot opens pull requests and must not be able to push to that branch.

The worker uses `repos[0]` for the Jira project key prefix. `PROJ-123` selects project `PROJ`.

### 6. Store secrets in Infisical

Jenkins reads path `/software-factory` from project `ops4-team-znzd` at `https://infisical.6sensehq.com`. Preview uses Infisical environment `dev`. Production uses `prod`.

Create these keys in both environments:

| Key                     | Rule                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `HOST_PORT`             | Host port published on `127.0.0.1`. Use a different port for preview and production. |
| `DATABASE_URL`          | Postgres URL reachable from the container. No loopback host.                         |
| `REDIS_URL`             | Redis URL reachable from the container. No loopback host.                            |
| `ADMIN_API_TOKEN`       | At least 16 characters. Protects `/metrics` and `/runs`.                             |
| `ANTHROPIC_API_KEY`     | Required by the current Jenkinsfile.                                                 |
| `LLM_MODEL_STRONG`      | Must exist in `config/pricing.yaml`.                                                 |
| `LLM_MODEL_CHEAP`       | Must exist in `config/pricing.yaml`.                                                 |
| `JIRA_BASE_URL`         | `https://your-domain.atlassian.net`                                                  |
| `JIRA_BOT_EMAIL`        | Bot account email.                                                                   |
| `JIRA_API_TOKEN`        | Bot API token.                                                                       |
| `JIRA_BOT_ACCOUNT_ID`   | Bot account id. Comments from this account are ignored.                              |
| `JIRA_WEBHOOK_SECRET`   | At least 8 characters. Same value configured on the Jira webhook.                    |
| `GITHUB_AUTH_MODE`      | Must be `pat` for this pipeline.                                                     |
| `GITHUB_PAT`            | Token that can clone the target repo and open pull requests.                         |
| `GITHUB_WEBHOOK_SECRET` | Same value configured on the GitHub webhook.                                         |

Jenkins currently writes `LLM_PROVIDER=anthropic` into the deployed `.env`. The application can also run with `LLM_PROVIDER=openai` and `OPENAI_API_KEY`, but this pipeline does not deploy that mode until the Jenkinsfile and Infisical path include those keys.

Jenkins also writes these non-secret values:

```
NODE_ENV=production
HOST=0.0.0.0
PORT=3000
ARTIFACT_DIR=/srv/factory/artifacts
DOCKER_SOCKET=/var/run/docker.sock
JIRA_AUTH_MODE=basic
GITHUB_AUTH_MODE=pat
PROJECTS_FILE=config/projects.yaml
PRICING_FILE=config/pricing.yaml
PUBLIC_BASE_URL=<DEPLOY_URL for this branch>
```

### 7. Confirm Jenkins credentials

The job needs these Jenkins credentials:

| Credential id                                   | Use                                                          |
| ----------------------------------------------- | ------------------------------------------------------------ |
| `github-pat-6sensehq`                           | Push the image to GHCR and create GitHub deployment records. |
| `ssh-6sensehq`                                  | Copy compose and `.env` to the VPS and run `docker compose`. |
| Infisical credential `6835f2d1ccea8e1cb5ed81e2` | Read `/software-factory`.                                    |

The Jenkins agent label is `docker-agent`. The agent must be able to run `docker build` and `docker push`.

### 8. Put HTTPS in front of the API

1. Issue a certificate for the public hostname.
2. Proxy `https://<host>/` to `http://127.0.0.1:<HOST_PORT>/`.
3. Forward the raw request body and the `x-hub-signature-256` header. Webhook verification uses the exact bytes Jira or GitHub sent.
4. Allow request bodies up to 1 MB. Larger bodies are rejected.
5. Confirm `GET https://<host>/healthz` will be reachable after the first deploy. Jenkins waits on that URL.

## Deploy

### 9. Run the Jenkins job

1. Push the commit that contains the filled `DEPLOY_URL_*` values, the real `config/projects.yaml`, and the pricing rows.
2. Start the Jenkins job for `test` first, then `main`.
3. Jenkins will:
   - create a GitHub deployment
   - build `ghcr.io/6sense-technologies/software-factory:<branch>-<build>-<sha>`
   - push that tag to GHCR
   - write `.env` from Infisical
   - copy `docker-compose.yml` and `.env` to the VPS directory
   - run `docker compose pull` and `docker compose up -d --remove-orphans --force-recreate`
   - poll `PUBLIC_BASE_URL/healthz` until it returns `200`
4. If the job fails, read the Jenkins log first. A missing Infisical key, an empty deploy URL, or a loopback database URL stops the pipeline before compose runs.

### 10. Check the containers on the VPS

SSH to the VPS and inspect the environment you just deployed:

```bash
cd ~/software-factory-prod
docker compose ps
docker compose logs api --tail=100
docker compose logs worker --tail=100
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:${HOST_PORT}/healthz
```

Load `HOST_PORT` from that directory's `.env` before the curl. Expect:

- `api` healthy
- `worker` running
- `/healthz` returns `200` and body `ok`
- API logs show a successful migrate, then listen
- neither process prints a `FAIL` doctor line

The API and worker refuse to start when a required credential, model price, or project field is missing. The log line names the check.

Admin checks, from the VPS:

```bash
curl -sS -H "Authorization: Bearer ${ADMIN_API_TOKEN}" http://127.0.0.1:${HOST_PORT}/metrics
curl -sS -H "Authorization: Bearer ${ADMIN_API_TOKEN}" "http://127.0.0.1:${HOST_PORT}/runs?issue=PROJ-1"
```

`/metrics` and `/runs` return `401` without the bearer token.

### 11. Register webhooks

Both webhook endpoints require HMAC SHA-256 of the raw body in header `x-hub-signature-256`, value `sha256=<hex>`.

Jira:

1. URL: `https://<public-host>/webhooks/jira`
2. Secret: the same `JIRA_WEBHOOK_SECRET` stored in Infisical
3. Events: issue updated, comment created, issue deleted
4. Confirm Jira, or a signing proxy in front of the factory, sends `x-hub-signature-256`. Unsigned deliveries return `401`.

GitHub, on each target repository:

1. URL: `https://<public-host>/webhooks/github`
2. Secret: the same `GITHUB_WEBHOOK_SECRET`
3. Content type: `application/json`
4. Events: pull request

A repeated delivery of the same event id is acknowledged and not queued again.

### 12. Smoke-test one ticket

Use `docs/pilot.md` after health is green.

1. Create a low-risk Jira issue in the configured project. The description needs Given, When, and Then. Keep the text free of `high_risk_areas`.
2. Move it to `Ready for Factory`, or add the `factory` label, as the allowed requester.
3. Confirm the API accepts the webhook (`200`) and the worker log shows the issue key.
4. Confirm the run stops at spec approval and the Jira comment is written by the bot account.
5. Approve the spec. Confirm a pull request opens against the protected base branch.

Stop if doctor goes red, a comment contains a secret, or a pull request opens without spec approval.

## Manual deploy, if Jenkins is unavailable

Use this only when the image tag already exists in GHCR.

1. On the VPS, create the deploy directory and a `.env` with the same keys Jenkins writes. Set `IMAGE_TAG` to the existing tag. Set `CONTAINER_NAME` to `software-factory-prod` or `software-factory-test`.
2. Copy `docker-compose.yml` into that directory.
3. Log in to GHCR and start the stack:

```bash
cd ~/software-factory-prod
echo "$GHCR_PAT" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
docker compose pull
docker compose up -d --remove-orphans --force-recreate
curl -sS http://127.0.0.1:${HOST_PORT}/healthz
```

4. Delete any local copy of `.env` from a jump host after the file is on the VPS. The file contains live secrets.

## Rollback

1. Find the previous good `IMAGE_TAG` from the last successful Jenkins build.
2. On the VPS, set that tag in `.env`.
3. Run `docker compose pull && docker compose up -d --remove-orphans --force-recreate`.
4. Confirm `/healthz` and the worker logs.
5. Leave Postgres in place. Migrations are additive. Do not drop factory tables as part of an image rollback.

To stop a bad run without rolling back the image:

```bash
curl -sS -X POST -H "Authorization: Bearer ${ADMIN_API_TOKEN}" \
  http://127.0.0.1:${HOST_PORT}/runs/<runId>/cancel
```

## Troubleshooting

| Symptom                                             | What to check                                                                                                                                                                       |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jenkins fails before build                          | `DEPLOY_URL_PROD` or `DEPLOY_URL_TEST` is empty.                                                                                                                                    |
| Jenkins fails in Infisical                          | A required key is missing or empty in `/software-factory`.                                                                                                                          |
| Jenkins rejects `DATABASE_URL` or `REDIS_URL`       | The URL uses `localhost` or `127.0.0.1`. Point it at `host.docker.internal` or the managed host.                                                                                    |
| API container exits immediately                     | Read `docker compose logs api`. A `FAIL` line names the missing config. Confirm `config/projects.yaml` and `config/pricing.yaml` in the image match the model ids.                  |
| `/healthz` never returns 200                        | API migrate failed, doctor failed, or `HOST_PORT` does not match the proxy.                                                                                                         |
| Worker exits immediately                            | Same doctor checks as the API. Also confirm `REDIS_URL`.                                                                                                                            |
| Worker cannot start a sandbox                       | Jenkins bootstrap log, host Docker socket path, socket permissions, and `docker image inspect factory-sandbox:node22`. `jenkins-deploy` must be able to use `/var/run/docker.sock`. |
| Webhook returns `401`                               | Secret mismatch, missing `x-hub-signature-256`, or a proxy that changed the body.                                                                                                   |
| Webhook returns `200` and the worker logs `missing` | The API queued the event, and the worker found no issue or active run for that Jira key. Check API and worker logs with the issue key before changing host config.                  |
| GitHub clone or pull request fails                  | `GITHUB_PAT` scopes, repository name in `config/projects.yaml`, and branch protection.                                                                                              |
| Preview and production collide                      | Give each environment its own `HOST_PORT`, `CONTAINER_NAME`, database, Redis, and public URL.                                                                                       |

## After deploy

- Keep `docs/runbook.md` for stuck runs, cancel, resume, and stale gates.
- Keep `docs/security.md` for the webhook, sandbox, and secret rules this deploy must preserve.
- Jenkins rebuilds `factory-sandbox:node22` when `images/sandbox/Containerfile` changes.
- Rotate `GITHUB_PAT`, Jira token, webhook secrets, and `ADMIN_API_TOKEN` in Infisical, then redeploy so Jenkins rewrites `.env`.
