# @fliwright/cli

Fliwright's command interface for developers, coding agents and CI. Node.js 22.12+ (22.x), 24.x, or 26+ is required.

## Self-hosted Cloud on Apple Silicon

Sign in to macOS with Node.js 26+ and run `npx --yes @fliwright/cli@0.1.2 cloud start`. Open [Workers](http://127.0.0.1:4780/workers), add a host and run the generated command on the same Mac. Keep the one-time code private. The CLI installs matching npm packages on demand. Both services run as login agents. Use `cloud status`, `worker status` and the corresponding `stop` commands for maintenance. Set up HTTPS and an identity proxy before using a separate host.

## One-command Codex integration

From a Flutter project root with `pubspec.yaml` and `lib/main.dart`:

```sh
npx --yes --package=@fliwright/cli@latest fliwright init --agent codex --yes
```

Requires the matching npm packages and `fliwright_bridge` to be published. The
CLI installs project dependencies, creates missing configuration and a bridge
entrypoint, installs the bundled automation Skills with their references in
`.agents/skills/`, and merges a managed section into `AGENTS.md`. No Codex CLI,
marketplace registration or Fliwright source checkout is required. Open a new
Codex chat after setup. Use `--entrypoint lib/main_dev.dart` for a flavor entry;
`--install false` writes files without running dependency installers.

Reruns preserve existing project configuration, rules outside Fliwright markers,
unmanaged same-name Skills and locally edited resources. Commit installed Skills
alongside `.agents/skills/.fliwright-managed.json` so unmodified managed files can
be updated on later runs. Read `data.agent.conflicts`, `checks`, `nextSteps` and
`status` (`configured` or `needs-attention`). A completed scaffold with pending
work exits 0; installer failures exit 3 with partial progress. `runtimeVerified`
is always false: setup only checks installation completion and static config
references. Start the bridge entrypoint and use `doctor --strict` for live
verification. Existing flavor/bootstrap behavior may need manual adaptation.

Maintainers: `pnpm --filter @fliwright/cli build` bundles the source automation
Skills into `dist/skills`, included by the npm package's `dist` file selection.
Regenerate CLI command docs before the final build so packaged references match
the installed command schema. The package smoke test exercises an extracted
tarball and checks that installer stdout cannot corrupt `--json`.

```sh
npx fliwright init
npx fliwright schema --json
npx fliwright schema app.interact --json
npx fliwright doctor --strict --json
npx fliwright run --test .fliwright/tests/cart.test.ts --scenario cart-ready --json --junit-output artifacts/junit.xml
```

Every leaf command accepts `--cwd`, `--json`, `--input <file|->`, `--deadline <milliseconds>` and `--session`.
Use `schema` to discover commands and `schema <command.path>` to inspect input, the JSON output envelope, result type, exit codes, effects and connection requirements. The envelope schema leaves command-specific `data` open; use generated feature references for its API details. Structured input rejects unknown fields and duplicate fields supplied both as flags and JSON. Booleans accept `--flag`, `--flag true`, or `--flag false`. Arrays accept repeated flags or a JSON array.

`--json` prints exactly one versioned envelope on stdout: `schemaVersion`, `command`, `requestId`, `ok`, and `data` or `error`. Progress uses stderr. For a journaled session operation, check `session status --session "$SESSION_ID" --operation-id "$OPERATION_ID" --json` before retrying a mutation. Exit codes: 0 success; 1 test/review failure; 2 invalid input; 3 environment/execution unavailable; 4 workflow conflict; 5 deadline; 130 cancellation. Deadlines request cancellation and wait for owned work to settle.

- `run` and `script <file>` execute finite Vitest runs. Select a session with `--session`, attach with `--vm-url` or launch with `--device-id`. Managed apps stop afterward unless `--keep-app-alive`. `--junit-output` is independent of JSON output. Test-attempt fixtures own endpoint leases and named scenario preparation, including retries. With native automation enabled, the supervisor creates its control channel before any app launch; the first selected attempt prepares the device and receives its fresh verified endpoint. Statically skipped tests do not launch an app or require an initial VM URL. Attach and ordinary Flutter managed runs retain initial endpoint acquisition.
- `record --session "$SESSION_ID" --duration 15` captures a bounded demonstration. Use `recording finish --task-id "$TASK_ID" --json` to finish a known recording after its controller detaches. Check the terminal state and Flow reference. Test readiness still requires deterministic scenario/assertion/replay evidence.
- For generated path tests, build or launch the app with `--dart-define=FLIWRIGHT_BUILD_ID=<id>` using the same build identifier as `generate-test --build-id <id>` and `run --build-id <id>`. Replay checks the running Bridge before each action and after it settles. Regenerate and approve older path tests to bind their individual trace attempts.
- `app` provides status, snapshot, find, observe, interact, screenshot, source-map, diagnostics, reload and debug-snapshot. Screenshots are files. Snapshot refs are opaque handles tied to the running app/isolate; reacquire them after restart.
- `scenario` lists, resolves, applies or resets named project scenarios. Business authentication uses app-owned auth seeding.
- `mock` lists the file catalog, reads Flutter routes/calls, applies one named rule, clears calls or resets routes/history/passthrough.
- `artifacts` reads reports, failures and timelines offline, diagnoses agent-visible failures and exports portable evidence. Select testId/attemptId when a run has multiple timelines.
- `artifacts report --plan .fliwright/test-plans/128/plan.bound.json --output artifacts/release-review.html` generates an offline release review report grouped by GitLab Item and saves a reusable review manifest alongside HTML. An existing manifest can be supplied with `--review` instead. Missing build metadata remains visible as a release blocker. Add `--require-qualified` as a CI prerequisite to release: unqualified tests exit 1 after the report is saved. Existing output files are never overwritten.
- `flow` provides recording-derived flows, test generation, runtime/Figma capture and review reports. Figma's external MCP remains a valid design input.
- `generate-test` and `tdd validate-spec` work offline. `tdd cycle --file ...` runs one finite CI cycle.

### Test app lifecycle

Without `--vm-url` or `--device-id`, the server first checks for a
[selected or unique session](#select-a-session). The following example selects a case declared with `test.platform('android')` by its title.

```sh
fliwright catalog --json
fliwright devices list --platform android --json
fliwright run --test .fliwright/tests/navigation.test.ts --test-name 'Android back navigation' --target lib/main_fliwright.dart --json
```

`run` reads the platform from the selected runnable cases. When no session
or pin supplies a target, it prefers a verified
matching app, then a free online simulator. Only an explicit case requirement
allows it to boot an existing simulator of that OS. Portable cases may join
either platform. Split Android and iOS requirements into separate runs with
`--test` or `--test-name`. Use `--device-id` to select a physical device.
`--target` and `--flutter-args` apply when launching Flutter. A compatible
running VM can still be reused. [Platform declarations](../fliwright-vitest/README.md#require-a-mobile-platform)

Use `run --vm-url "$VM_URL"` to borrow an existing app.
CLI, Studio and VS Code share one Fliwright Server cleanup step after test
evidence is saved. Reusable apps return home once, including on assertion
failure. Configure `lifecycle.goHome` with a project-relative module that
exports `goHome(context: GoHomeContext)`. Without a hook the server uses
`page.resetToHome()`. The 20-second cleanup deadline and any errors affect
`data.homeReset` independently of the test outcome. Use `--test-app-finish
keep-alive` to preserve the last screen.

Use `--device-id "$DEVICE_ID" --target <entrypoint>`
for a managed build, install and launch. The managed run stops its launch by
default. `--keep-app-alive` requests detach after a completed managed run.
Managed native Android emulator installations require stop and restoration.
Use `--self-managed-app` when the test fixture owns app preparation and cleanup
and can start without an initial VM Service.

The VS Code **Tests** view defaults to returning the attached app to its home
route after execution. Configure the editor's start and finish behavior in
its workspace settings. [VS Code test app lifecycle](../fliwright-vscode/README.md#test-app-lifecycle)

## Release test review

Use the [`gitlab-test-plan` Skill](../../.agents/skills/gitlab-test-plan/SKILL.md)
to generate a test plan: it prioritizes the Item's acceptance checklist and uses
requirements as a fallback only when no checklist exists. The separate
[`@fliwright/test-plan`](../test-plan/README.md) helpers fetch sources, validate
acceptance references/coverage and record bindings. The current AI session
designs the cases; the helpers do not invoke AI. Case IDs connect criteria,
automation files and complete runner titles to real execution evidence.

The release review manifest references the complete bound plan. `plan` resolves
relative to this manifest:

```json
{
  "runId": "RUN_ID",
  "release": {
    "app": "My App",
    "version": "2.8.0",
    "build": "20800",
    "commit": "TESTED_COMMIT",
    "platform": "iOS",
    "environment": "staging"
  },
  "plan": "test-plan.bound.json"
}
```

All fields are required. Missing, unbound, ambiguous, skipped, interrupted,
failed or unlinked tests, unresolved requirement questions, uncovered acceptance criteria, Items without cases,
runner errors, expected-failure acceptance cases, incomplete/disabled evidence,
inconsistent summaries, or a different runId prevent qualification. A run without
a review manifest cannot qualify. Successful retries retain the full attempt history.

```sh
fliwright artifacts report RUN_ID --runs-root artifacts/runs \
  --review .fliwright/release-review.json \
  --output artifacts/release-review.html --allow-partial --require-qualified --json
```

If no review manifest exists, pass `--plan .fliwright/test-plans/128/plan.bound.json`
instead of `--review`. The command writes `release-review.review.json` next to
the HTML and returns its `reviewPath`. It includes all planned cases even when
bindings, execution results or release metadata are missing. Unknown release
fields may be omitted; `missingReleaseFields` lists them and blocks release.

Use `run --release '{"app":"My App","version":"2.8.0","build":"20800","commit":"TESTED_COMMIT","platform":"iOS","environment":"staging"}'`
to retain confirmed build identity with actual execution results, including
failed runs and exported `report.json`. Reports reuse that identity and block
conflicting review metadata. The CLI does not infer it from the checkout or
independently verify which binary was installed.

The gate exits 0 only when `data.releaseReady` is true; otherwise it saves the
report and exits 1 with blockers. A partial report never qualifies. The HTML
opens offline and uses the Cloud report layout. Printing and PDF export keep the
current filters and expanded details. Plan-linked reports include GitLab Item
links and acceptance criteria from the saved plan without refreshing GitLab.
Human reviewers must confirm requirement coverage, the tested build and commit,
and approve release separately. Report generation does not publish the App.

## Shared local server

CLI, VS Code and Studio use Fliwright Server over a private Unix socket. The
CLI package includes the runtime entry point. No separate service install or
MCP configuration is needed. Run from the target project root or keep `--cwd`
consistent. Help and schema run locally. Project commands start the server on
demand, even when they only inspect saved files.

| Command | Scope and effect |
| --- | --- |
| `fliwright server status --json` | Passive probe. An absent instance returns `data.state: "stopped"`. A live instance reports its state, `instanceId`, `serverVersion`, `activeCount` and `retainedCount` across projects. |
| `fliwright server start --json` | Optional warm-up. Reuses a running instance without launching Flutter. |
| `fliwright session list --json` | Sessions in this project and runtime root. Check `connected`, device identity, `leaseScope`, `operations` and `activeTaskIds`. |
| `fliwright server stop --json` | Maintenance only. In-flight requests, active work or retained sessions can return `SERVER_BUSY`. Coordinate with other clients before stopping the instance. |

Studio, VS Code and CLI share one Server per user at `~/.fliwright/server/default`.
Older `default-v2` through `default-v4` socket paths reach the same PID and
`instanceId`. A new client also looks for existing instances at those paths.
`server status --json` reports `protocolVersion`, `workerVersion`, `pid` and
`serverRevision` when available. `upgradePending` means this client has a newer
Server revision. Probing never starts or upgrades a process.

A normal connection upgrades an older compatible Server after all tasks and
retained sessions have ended. Until then, clients use negotiated capabilities
and retry the upgrade on a subsequent connection. A newer release is never
automatically downgraded. Protocol mismatch or multiple busy legacy instances
require operator action. See [troubleshooting](../../docs/release/troubleshooting.md).

`server start --json`
returns the selected socket in `data.endpoint`. Set `FLIWRIGHT_SERVER_DIR`
to a private directory owned by the current user (mode `0700`) to select another
instance. `FLIWRIGHT_RUNTIME_ROOT` selects project runtime data separately.
Session journals default to `~/.fliwright/<project-path>/sessions/`. The project
partition replaces each path separator with `-`, including the leading one.

### Select a session

Reuse an eligible connected session from `data.sessions[]` or open one.
`session open` can return an existing match. With no target it can discover
a running app. Use `--vm-url` for a specific attachment or `--device-id` for
a managed target. A new managed launch starts TDD automatically.

```sh
fliwright session list --json
# If the intended app has no session, use the current Flutter VM Service URL.
fliwright session open --vm-url "$VM_URL" --json
# Set SESSION_ID to the selected sessionId.
fliwright session status --session "$SESSION_ID" --json
fliwright app snapshot --session "$SESSION_ID" --json
fliwright tdd status --session "$SESSION_ID" --json
```

Use `--session` or its fallback `FLIWRIGHT_SESSION` on subsequent commands.
Clear the variable before pinning a different VM or device. App operations
and recordings can acquire a session implicitly. Without a URL or device pin,
`run` and `script` use the selected session or a unique eligible session to
resolve the endpoint for an isolated job. With no matching session and no
explicit session ID, normal target selection applies. For `SESSION_AMBIGUOUS`,
select the intended ID explicitly. A task ID controls a server task. A run ID
identifies saved test evidence.

### Persistent TDD

For a new attachment without an active TDD runtime, start and focus a test.
Check existing focus and ownership before changing a reused runtime.

```sh
fliwright tdd start --session "$SESSION_ID" --scenario cart-ready --json
fliwright tdd focus --session "$SESSION_ID" --file .fliwright/tests/cart.test.ts --json
fliwright tdd cycle --session "$SESSION_ID" --json
# Clean up only the runtime and session you started, once no other client needs them.
fliwright tdd stop --session "$SESSION_ID" --json
fliwright session close --session "$SESSION_ID" --json
```

Closing a session affects all clients using it. For `RESOURCE_BUSY`, check
active tasks and coordinate with their controller. Leave the shared server
running after normal work. The server checks for idle shutdown after five
minutes without clients and stays up while work or retained sessions remain.

## Command documentation for Skills

Read the [task and command index](https://github.com/0x01lab/fliwright/blob/main/.agents/skills/fliwright-cli-workflows/references/commands/index.md)
for one page per CLI command: purpose, prerequisites, parameter meanings,
examples, result fields, side effects and failure recovery. The CLI workflow
Skill bundles these references, so an installed Skill can read them without
cloning this repository. Use `fliwright schema <command.path> --json` to confirm
the installed version’s contract.

Maintainers: edit semantic guidance in `docs/command-guide.mjs` and parameter
explanations in `docs/parameter-guide.mjs`; the registry remains the source of
truth for command inventory, types, flags and defaults. After building the CLI,
run `pnpm docs:cli`, `pnpm plugin:sync`, and `pnpm docs:cli:check` from the repository
root. The check rejects undocumented/stale commands, missing parameter guidance,
broken links, unparseable examples and source/plugin drift. CI runs this check
after the build. Regenerate `docs/features/` with
`node scripts/generate-feature-docs.mjs` to reuse the same command pages there.

Runtime data defaults to `~/.fliwright/<project-path>/`: `runs/` for reports and
evidence, `cache/` for reusable/inspection data, `recordings/` for raw captures,
and `reviews/` for design review output. Set `FLIWRIGHT_RUNTIME_ROOT` for the
whole local project partition, or configure `runsRoot`, `cacheRoot`, and
`paths.recordings` in `fliwright.config.ts` independently. `FLIWRIGHT_RUNS_ROOT`
and `FLIWRIGHT_CACHE_ROOT` override those project settings. Explicit invocation
options have highest priority. Relative paths use the project root and `~/`
expands to the current user's home. Authored tests, scripts, rules and Flow
files stay in the project. Existing data is preserved without automatic migration.


Report readers import `artifactReferences` and its `ArtifactReference` type from
`@fliwright/cli/artifacts`. This entry enumerates and rewrites schema-owned evidence
paths without loading test execution or device runtimes. Source locations and
arbitrary metadata are excluded. Execution helpers use `@fliwright/cli/run`.

The `@fliwright/cli/run` export also provides `withFlutterAndroidApk` for owned
Android Debug builds. It validates the app entry and build arguments, reads
Flutter's build directory, bounds tool output and process-group lifetime, and
passes a private APK plus its SHA-256 to a callback. It performs no device work.
Managed native Android emulator runs now build and install on their first actual
attempt, then relaunch the same verified installation without flutter run. Set
`native.tools.apkAnalyzer` to the local Android SDK analyzer executable. This
installed-app path rejects keepAppAlive and requires a dedicated emulator for a
new installation; physical Android and iOS keep their existing launcher.
The child independently reads installed APK/UID/PID and the complete expected permission set before executing any test body, records sanitized readback metadata and repeats this for retries. Ordinary attempts currently prepare an empty permission declaration; nonempty permission scenarios remain gated until declaration integration and platform acceptance.
