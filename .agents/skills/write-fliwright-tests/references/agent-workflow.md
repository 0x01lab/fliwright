# Agent workflow

Use the `fliwright-cli-workflows` Skill for command discovery and session/CI workflow.

1. Inspect `fliwright schema --json` and the selected command schema.
2. Read the app with `app snapshot` and `app observe`; use stable query locators in durable tests.
3. Record with a finite `record --duration` or generate a draft with `generate-test --input`.
4. Prepare a named composed scenario and run `run --scenario <name> --json`.
5. Diagnose through offline `artifacts failures`, `artifacts timeline`, and `artifacts show`.
6. Read readiness and evidence before accepting generated tests; retain CI artifacts on failure.

Fliwright Server can reuse sessions across clients. Check `session list --json` before `session open`, pin the target with `--session` and close only your own unused sessions. See [shared sessions](../../fliwright-cli-workflows/references/run-lifecycle.md#shared-sessions).
