# Pilot

Do not point the factory at a repository until `factory doctor` is green on the real `.env`. This file is the dry-run plan. It does not record a live run.

1. Choose a low-risk repository with branch protection on the configured `base_branch`. Keep `high_risk_areas` at least `auth`, `payments`, `migrations`, `infra`, and `secrets`.
2. Set `max_concurrent_runs`, `max_cost_usd_per_run`, `max_runs_per_day`, and `max_stage_attempts` in `config/projects.yaml`. The sample values are 2, 5, 20, and 3.
3. Run doctor. Start the API and the worker only after every check passes.
4. Send one Jira issue whose description has Given, When, and Then, and whose text does not match a high-risk area. Confirm the run stops at spec approval and the comment was written by the bot account.
5. Approve the spec in Jira. Confirm the pull request targets the protected base branch and that the bot cannot push to that branch.
6. Reject the spec once on a second issue and confirm a revised spec comes back for approval. Close the pull request without merging if you want to stop there.

Stop the pilot if doctor goes red, a comment contains a secret, or a run opens a pull request without a spec approval.
