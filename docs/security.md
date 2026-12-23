# Security

- [x] Jira and GitHub webhook bodies are verified with HMAC SHA-256 before they are stored or queued.
- [x] A repeated delivery of the same event id is acknowledged and not queued again.
- [x] Request bodies over 1 MB are rejected.
- [x] Webhook callers are rate limited.
- [x] Admin routes require the bearer token. Health is the open route.
- [x] Diffs are refused when they touch a forbidden path or a detected secret.
- [x] Outgoing Jira comments are passed through the same secret redaction.
- [x] The agent permission layer rejects path escape, symlink escape, and shell metacharacters. Deny globs win.
- [x] The sandbox drops capabilities, uses a read-only root, and starts with `--network none`. The model key is not placed in the container argv.
- [x] Per-run token, cost, and wall-clock budgets stop a stage. Cost above the project maximum escalates to a human.
- [x] The API and worker refuse to start when `factory doctor` reports a missing credential, model price, or project field.
- [ ] A live secret scan of an external bucket. The filesystem store is the shipped adapter. The artifact port is unchanged for a later S3 adapter.
- [ ] A production review of the example pricing numbers. They are placeholders until you set the rates you pay.
