---
name: fliwright-cli-workflows
description: Inspect and automate Flutter and native mobile UI, set Mock state from natural-language goals, compare runtime screenshots with Figma during UI development, prepare ADB/XCTest sessions, run tests in CI, record workflows, diagnose artifacts, and manage Fliwright Server, shared sessions and focused reruns through the CLI.
---

# Fliwright CLI workflows

Start with the [task and command index](references/commands/index.md), then read only the matching command pages. Every leaf command documents when to use it, prerequisites, flags/JSON fields, examples, results, effects and recovery. Read [shared invocation and CI conventions](references/commands/common.md) for JSON envelopes, lifecycle and exit codes. These references ship with the Skill; they do not require a Fliwright repository checkout.

Run the project's installed `fliwright` executable (`pnpm exec fliwright` or `npx --no-install fliwright`). Discover current commands with `fliwright schema --json`; inspect exact input with `fliwright schema <command.path> --json`. Use `--input file.json` or `--input -` for nested structures. Do not invent flags or bridge methods. Treat JSON envelope `ok` and process exit code as authoritative; read `data` even on failure.

For native UIKit/Android UI, system dialogs, input, capability readiness and device recovery, read [native workflows](references/native.md). Configure the exact device/app before ownership; iOS needs an explicitly prepared Simulator XCTest Runner. `page` targets Flutter, `native` targets allowlisted platform UI. Native tests share the managed device owner; do not start a second session against it. A declared capability is usable only when both support and readiness pass.

## Select the app through Fliwright Server

CLI, VS Code and Studio share a local server. Project commands start it on demand. Use [server status](references/commands/command-server.status.md) for a passive check. A ready server does not prove the app is connected. Leave the server running after routine work. See [server lifecycle and recovery](references/commands/common.md#shared-local-server).

Before live work, run `session list --json` in the target project. Check `data.sessions[]` for the intended connected app, device, `operations` and `activeTaskIds`. Pin the session with `--session "$SESSION_ID"`. If needed, use `session open --json` or pin a VM URL or device at open time. Save `data.sessionId` and check whether it already existed. For `SESSION_AMBIGUOUS` choose the correct ID explicitly. For `RESOURCE_BUSY` coordinate with the controller. Close only sessions you created and no one else needs.

Choose a finite command for CI or a single task. For `run`, check `catalog --json` for the selected cases' `platform` and `disabled` fields. Split Android and iOS requirements with `--test` or `--test-name`. `run` and `script` execute isolated jobs. Without `--vm-url` or `--device-id` the server first checks the selected session (`--session` or `FLIWRIGHT_SESSION`) or a unique eligible session for an endpoint. Clear an inherited session before pinning another target. With no session or pin, the runner reuses a compatible app or a free online simulator and can boot an existing simulator only for a required OS. Use `--device-id` for a physical device or a specific managed launch. [Device selection, verification and app lifecycle](references/run-lifecycle.md)

## Recover interrupted work

Session status remains queryable during long operations. For a journaled session operation with a lost response, inspect `session status --session <sessionId> --operation-id <id>` using the returned operation ID before retrying a mutation. If no operation ID was received, query `session status --session <sessionId> --json` for active `data.operations`, then inspect the relevant journal entry. An empty active list does not prove a mutation never ran; inspect app/artifact evidence if its identity remains unknown. Cancel a known operation with `session cancel --session <sessionId> --operation-id <id>`; do not rerun uncertain mutations automatically.

For a server task, use its task ID and task-specific controls. For example, check `explore status` before resuming exploration. Keep artifact run IDs for test evidence.

## Workflows

For a persistent page map, use [page exploration](../fliwright-exploration/SKILL.md). For individual interactions, inspect with `app snapshot`, `app find` and `app observe`, then `app interact`. Snapshot refs are opaque and app/isolate-specific. Reacquire after restart. Durable tests use stable Key/semantics/text locators, never literal snapshot refs. Screenshots and reload captures return file paths. `app debug-snapshot` includes independent diagnostic channels and labels partial results.

For natural-language Mock setup, use [mock list](references/commands/command-mock.list.md) to discover rules, then read their endpoint JSON and resolved `baseRule` content to select responses matching the requested state. Apply each selection with [mock apply](references/commands/command-mock.apply.md), specifying method, endpoint and rule name; verify active Flutter routes with [mock status](references/commands/command-mock.status.md). The agent chooses rules; the CLI executes them. Report missing suitable rules rather than guessing. A setup-only request does not require writing tests or new scenarios.

After implementing a UI change, follow the [screenshot-based UI review](references/visual-review.md).
Capture the affected states with `app screenshot --json` and open each returned
`data.path` with the agent's image tool. When a Figma design is available,
compare the app with a screenshot or export of the matching frame. Repeat the
review after visual fixes.

When exploring or operating a Flutter app where prior UI discoveries may be reusable, also read [fliwright-agent-memory](../fliwright-agent-memory/SKILL.md). It defines how to load project-local memory before acting and distill verified findings before finishing.

For durable tests use `write-fliwright-tests`. Prepare app-owned state through a named composed scenario, including `auth.seedLoggedIn` for authenticated tests. `run --scenario <name>` applies it before every test attempt, including retries. Do not use real login or generic provider overrides as business-test setup.

For Web/Flutter parity tests, check browser startup with `doctor --playwright --strict --json`, then select the Vitest case with `run`. The test selects its scenario through `fixture.flutterScenario`. Read `data.parity[]` for each attempt's `parityStatus` and `reportPath`. Use `artifacts export` when handing off the report and attached screenshots. [Parity test authoring and diagnosis](../write-fliwright-tests/references/parity-testing.md)

For project support parameters that users edit in VS Code and reuse in CLI or script runs, use the [Support Settings authoring guide](../write-fliwright-tests/references/support-settings.md). Bind environment variables or pass typed `overrides` for a run that needs specific values.

For shared plus GitLab Item-specific HTTP responses, use source-qualified rules
in a named scenario; read the [rule-set guide](../write-fliwright-tests/references/mock-rule-sets.md)
when authoring or migrating it. `scenario resolve` checks composition without
reading endpoint JSON; offline file validation uses core `resolveMockRuleSet`.
`mock apply` selects one directory rule and does not compose a rule set or provide
attempt isolation. For suites with different scenarios, select per test with
`test.scenario(name)` and omit a conflicting global `--scenario`.

Local runs and GitLab Item acceptance use the project's resolved run root; omit `--runs-root` and input JSON `runsRoot` unless the user requests an override. Run evidence defaults to `~/.fliwright/<project-path>/runs/`. Record returned run IDs and artifact paths. See the [storage conventions](references/commands/common.md#ci-evidence) for path encoding and overrides; the VS Code Run Viewer does not discover roots overridden only in another CLI process.

Run CI with `run --test <pattern> --scenario <name> --json --junit-output <path> --runs-root <artifact-directory>` when a portable artifact root is needed. Use `--deadline` for the whole command and `--timeout` for each test. Upload the run root and JUnit output with an always-run CI artifact step. Exit codes: 0 success, 1 failed test/review, 2 invalid input, 3 unavailable runtime, 4 workflow conflict, 5 deadline, 130 cancelled.

Read failure evidence before editing code: `artifacts failures`, `artifacts timeline`, `artifacts show`. These work without an app or connection session. For multi-attempt timelines pass `--test-id` and `--attempt-id`. Export with `artifacts export --output <directory>`; request `--allow-partial` explicitly when recovering interrupted runs. Use `artifacts diagnose` for optional AI diagnosis.

Use `record --session "$SESSION_ID" --duration 15 --json` for bounded captures. For an authorized detached recording with a known task ID, use [recording finish](references/commands/command-recording.finish.md) and check the terminal state and artifact reference. Treat recorded and `generate-test` output as drafts until verified. For test-first Flutter feature work use [Flutter app TDD](../fliwright-tdd/SKILL.md). For session commands and focused reruns see [TDD execution](references/tdd.md).

For repeatable multi-screen review artifacts, Flow review uses `flow review-bundle`, `flow review-capture-runtime`, Figma capture and `flow review-report`. Pixel comparison is optional supporting evidence; it does not explain design differences or replace visual inspection. External Figma MCP can provide design screenshots; Fliwright itself has no MCP server.
