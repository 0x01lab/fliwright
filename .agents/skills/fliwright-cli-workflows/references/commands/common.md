---
purpose: Shared CLI invocation, result and recovery conventions
---

# CLI conventions

Use the project’s installed executable: pnpm exec fliwright or npx --no-install fliwright. Examples abbreviate this as fliwright. Run from the target project root, or set --cwd explicitly. Read only the relevant pages in the [command index](./index.md).

## Common options

| Flag | Meaning |
| --- | --- |
| --cwd <directory> | Project root for config, sessions and project-relative inputs. Keep it consistent across session calls. |
| --json | Emit one versioned JSON envelope on stdout. Progress goes to stderr. |
| --input <file> | Read a JSON object with camelCase command-specific keys. - reads stdin. The file is resolved from cwd. |
| --deadline <ms> | Positive integer millisecond budget for the whole command; owned cleanup may take longer. |
| --session <id> | Select a shared project session for supported commands. Falls back to FLIWRIGHT_SESSION. |
| --help | Show generated command usage without execution. |

Positional fields such as script file, scenario name and flow id can instead be supplied in the input JSON. They are not flags. Unknown fields and duplicate fields supplied through both CLI and JSON are rejected. Common options belong on the CLI, not inside --input JSON. Boolean flags accept an omitted value (true), true or false; do not invent --no-* flags. Array flags can be repeated or accept a JSON array. Prefer --input for nested objects and arrays of objects. Do not pass a CLI envelope as input: extract the command’s data and construct its expected input object.

--cwd does not uniformly rebase every explicit path: some Flow output/input paths are passed directly to filesystem APIs. When executing from outside the project, use absolute explicit paths as well as --cwd. source and snapshot generation fields contain content, not paths. All time budgets are milliseconds except record --duration, which is seconds.

Discover the installed surface with fliwright schema --json. Inspect a command with fliwright schema app.interact --json. The input schema is strict. The output schema covers the outer envelope, with an open command-specific data value; it is not a complete result type validator. The documentation describes useful result fields, not an exhaustive machine result schema.

## JSON result

```json
{"schemaVersion":1,"command":"app.snapshot","requestId":"REQUEST_ID","operationId":"OPERATION_ID","ok":true,"data":{"snapshot":"...","refs":[]}}
```

For journaled session operations, use operationId to look up the outcome. Server tasks have their own taskId. Use the runId in the returned artifacts to inspect test evidence. Failure has ok:false and error:{code,message,retryable:false}; data may still contain important evidence. Some successful commands return no data. Check process exit code and ok, then command-specific readiness/partial/status fields. For example, doctor without strict, a draft recording, partial debug capture, or a blocked DevAssist result can complete without demonstrating the intended business success.

## Exit codes and recovery

| Code | Meaning | Next action |
| --- | --- | --- |
| 0 | Command completed | Inspect command-specific status, readiness and completeness. |
| 1 | Test, spec validation or review failed | Keep data/artifacts; inspect failures, missing targets or invalid spec issues. |
| 2 | Invalid input | Inspect schema and conditional requirements; correct input before rerunning. |
| 3 | Execution/environment unavailable | Inspect error and retained evidence; check doctor, endpoint and provider availability. |
| 4 | Workflow conflict | Check session/runtime state, version and endpoint ownership. |
| 5 | Deadline exceeded | Query operation status and inspect artifacts; increase budget only after understanding the outcome. |
| 130 | Cancelled | Inspect final operation state and evidence before retrying. |

SIGINT/SIGTERM request cancellation. Recording’s first SIGINT is a graceful stop/flush; a second interrupts finalization. A session cancellation acknowledgement is not final completion. After a lost response, use session status --session "$SESSION_ID" --operation-id <operationId> --json. Do not replay an uncertain app mutation automatically. The worker’s queue prevents concurrent mutation while owned work settles.

## Shared local server

CLI, VS Code and Studio use the same Fliwright Server by default. Project commands start it on demand, including commands that need no live app. Help and schema work locally. The server uses a private Unix socket under the current user’s account. FLIWRIGHT_SERVER_DIR selects a server directory (default ~/.fliwright/server/default). Keep the same directory, project root and runtime root across clients.

- [server status](./command-server.status.md) probes without starting anything. A stopped server is normal. Ready describes the server, not the app.
- [server start](./command-server.start.md) is optional. It starts or reuses the instance. Use [session list](./command-session.list.md) to see this project’s sessions, then check connected, device identity, operations and activeTaskIds.
- SESSION_AMBIGUOUS means multiple sessions match. Select the intended ID explicitly. SESSION_UNAVAILABLE calls for a fresh list and a check of the bridge-enabled app. RESOURCE_BUSY means another task or controller needs attention. Wait or coordinate with its owner.
- Leave the server running after routine work. [server stop](./command-server.stop.md) affects every project on the instance. SERVER_BUSY protects active work or retained sessions. Inspect the server counts and coordinate with other clients.

## Connection and TDD lifecycle

The following example assumes a fresh attachment. If session list already contains the target, use its sessionId and inspect tdd status before changing the runtime. Skip cleanup of sessions and runtimes belonging to another client.

```sh
fliwright session list --json
fliwright session open --vm-url "$VM_URL" --json
# Set SESSION_ID to data.sessionId from the result.
fliwright app snapshot --session "$SESSION_ID" --json
fliwright tdd status --session "$SESSION_ID" --json
# Start only if this attachment has no TDD runtime.
fliwright tdd start --session "$SESSION_ID" --json
fliwright tdd focus --file .fliwright/tests/counter.test.ts --session "$SESSION_ID" --json
fliwright tdd cycle --sync reload --session "$SESSION_ID" --json
# Stop and close only what you started and no one else needs.
fliwright tdd stop --keep-app-alive true --session "$SESSION_ID" --json
fliwright session close --session "$SESSION_ID" --json
```

A new managed launch with session open --device-id DEVICE_ID starts TDD automatically. Session open can return an existing connection. App commands and record can also acquire one implicitly. Use --session to pin the target and omit --vm-url and --device-id. Check FLIWRIGHT_SESSION before choosing a different target.

Run and script execute isolated jobs. Without an explicit URL or device, the server resolves the selected session or a unique eligible session to its endpoint before normal target selection. Record uses a shared recording task. Use [recording finish](./command-recording.finish.md) only with a known recording task ID after the previous controller detaches.

Use named composed TestScenario declarations for repeatable environments. Authenticated business tests seed app-owned auth state through auth.seedLoggedIn. run --scenario applies setup before every attempt/retry; manually applying a baseline is useful for exploration but does not replace fixture setup. Strict startup isolation requires managed launch plus app-side waiting bootstrap.

## CI evidence

```sh
fliwright run --vm-url "$VM_URL" --scenario logged-in --json \
  --junit-output artifacts/junit.xml --runs-root artifacts/runs \
  --output artifacts/report.json --deadline 180000
```

Run root precedence is explicit --runs-root (or runsRoot in --input JSON), FLIWRIGHT_RUNS_ROOT, project config, then <runtimeRoot>/runs. By default runtimeRoot is ~/.fliwright/<project-path>, replacing every / or \\ in the complete project path with - and preserving the leading dash; FLIWRIGHT_RUNTIME_ROOT overrides this project partition. Relative roots resolve from the project config directory; ~/ expands to the user's home. Configure cacheRoot independently (default <runtimeRoot>/cache).

For local tests, scripts and GitLab Item acceptance, omit invocation-level runsRoot overrides and use the project's resolved root so CLI history and the VS Code Run Viewer see the same runs. Keep one canonical plan.json and its generated coverage.md under .fliwright/test-plans/<iid>/, plus only scenario/mock/design inputs used by tests. Drafts, updates and catalogs are temporary; do not duplicate run JSON, JUnit or command envelopes in the Item directory. Put release reports and their immutable plan snapshots in the selected run outputDir. Record the actual runId and artifact paths returned by the CLI rather than creating an Item-local runs directory. --output changes only the JSON report destination, not the run root. The CI example uses an explicit root for portable upload; preserve deliberate user/config overrides and use that same root for offline queries. The Run Viewer does not discover roots supplied only to a separate CLI invocation.

The named scenario and test selectors must exist in the target project. Use --device-id with a bridge-enabled target instead of --vm-url for an owned launch. Preserve the runner exit code. Upload artifacts/runs, report.json and junit.xml in an always-run CI step, including failed/cancelled runs; artifact finalization can itself fail, so retain any paths supplied in data. --output is JSON, --junit-output is XML. Investigate offline with artifacts show/failures/timeline using the same --runs-root; select testId and attemptId when multiple attempts exist.
