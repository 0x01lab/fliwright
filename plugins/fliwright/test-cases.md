# Fliwright Plugin Smoke Tests

Run these prompts in a new Codex chat after reloading the updated plugin. Use a
target project with Fliwright installed and a bridge-enabled Flutter app for
live checks. Examples abbreviate the project's `pnpm exec fliwright` or
`npx --no-install fliwright` as `fliwright`.

Validate skill selection and observable CLI results. Fliwright execution uses
Skills + CLI; Figma MCP is an external design integration only. If a live app
or required capability is unavailable, report that limit and run the available
static/offline checks.

## Test Authoring And Authenticated Scenarios

Prompt:

```text
Use Fliwright to write a regression test for an already signed-in user opening their account screen.
```

Expected:

- `write-fliwright-tests` triggers and the agent inspects existing tests,
  app-owned capabilities and project configuration.
- The test lives in `.fliwright/tests/`, uses stable locators and meaningful
  timeline-aware assertions, and reuses the project's support fixture.
- A named composed `TestScenario` prepares authentication through
  `auth.seedLoggedIn` and validates it with `auth.getStatus`. The agent does not
  use real login, a mocked login response, or an auth provider override as setup.
- `test.scenario(name)` or `run --scenario` selects the baseline before every
  attempt, including retries. Scenario names, routes and Keys match the app.
- A new direct Vitest setup includes `fliwrightPreset(projectConfig)`. The agent
  checks generated/edited TypeScript, then validates against the app when available.

## GitLab Acceptance To Release Review

Prompt (replace the URL with an accessible real Item):

```text
Use $gitlab-test-plan to complete the test plan, Fliwright scripts, bindings, execution validation and release review HTML report for this GitLab Item: <Item URL>.
```

Expected:

- The agent discovers the helper CLI and reads the Item, prioritizing its
  acceptance checklist; no nested AI process is launched.
- It composes `write-fliwright-tests`, checks existing coverage and continues
  from planning through binding and available validation without separate prompts.
- Source snapshots, plan, coverage and scripts belong to the target project.
  A plan-only variant does not generate scripts or run the app.
- With confirmed release metadata and actual run evidence, it produces the
  review HTML. Failed or incomplete results remain blocking in that report.
- Missing tools, access, runtime or release metadata are reported accurately;
  no invented metadata, GitLab mutations or App release occurs.

Report-only variant:

```text
Use $gitlab-test-plan to generate a release review HTML report from the existing review manifest <review.json path> and its saved run artifacts.
```

- The agent checks the manifest-selected run and renders its saved evidence.
  It does not refetch GitLab, edit scripts or rerun tests.
- Passing and failing results are included. Missing inputs or incomplete
  evidence remain explicit blockers; the report does not grant release approval.
- Remove the review manifest but keep the bound plan and an identifiable saved
  run: the agent uses `artifacts report --plan`, which writes a reusable review
  manifest alongside the HTML. Missing version/build/commit must not prevent
  Item, acceptance criteria and all planned cases from appearing in the report.
- Confirmed metadata passed with `run --release` survives failed runs and
  artifact export. Conflicting review metadata blocks qualification.

## Mock Rules

Prompt:

```text
Add a Fliwright mock rule for POST /api/v1/profile with success and server-error responses.
```

Expected:

- `write-fliwright-mock-rules` triggers.
- The agent writes `.fliwright/mocks/api/*.json` and updates the index as needed.
- Repeated endpoint fields use `baseRule`; fields absent from an inherited
  error body use `removeBodyFields`.
- The agent validates endpoint files with `resolveMockRuleSet`; the agent inspects installed CLI
  schema before using `mock list` or `mock apply` for further validation.

## Shared server and session selection

Prompt:

```text
Check whether Fliwright Server is running without starting it or connecting to Flutter.
```

Expected:

- The agent uses `server status --json` and reports `data.state`. It treats
  `stopped` as a valid result. It does not call `session list` for this probe.
- When running, server counts cover all projects. The agent does not infer
  app connectivity or stop the shared server.

## CLI Discovery And App Inspection

Prompt:

```text
Connect to the running Flutter app and tell me what is visible on the current screen.
```

Expected:

- `fliwright-cli-workflows` triggers and reads only relevant command guides.
- The agent checks `schema --json` and relevant `schema app.*` contracts,
  then uses `app snapshot`, `app observe` or `app debug-snapshot` as appropriate.
- The agent checks `session list --json` before opening a session and selects
  the intended shared connection with `--session`. It closes only a new
  session that no other client needs. It leaves Fliwright Server running.
- The agent checks envelope `ok`, exit status and partial-result markers;
  screenshots are file artifacts and snapshot refs are not committed to tests.
- Missing VM endpoints or bridge capabilities produce a clear availability result.

## Recording And Draft Readiness

Prompt:

```text
Record a 15-second demonstration of this Flutter checkout flow and turn it into a Fliwright test draft.
```

Expected:

- `fliwright-cli-workflows` handles recording and `write-fliwright-tests` handles
  the resulting automation code.
- The agent discovers `schema record --json` and uses bounded `record --duration`.
- The agent can record on a shared session with `--session`. It prepares the
  current app baseline before capture because `--scenario` describes generation/replay and does not apply it before recording.
- The agent checks readiness, issues and confirmed assertions. Generated output
  remains a draft until verification evidence supports a stronger status.

## Flow Review

Prompt:

```text
Create a review plan for the checkout Fliwright flow and its Figma bindings.
```

Expected:

- `fliwright-flows` handles the flow document and `fliwright-cli-workflows`
  supplies exact commands when needed.
- The agent uses `.fliwright/flows/*.flow.json`, validates structure and inspects
  `schema flow.review-plan --json` before creating the plan.
- A plan can be created offline. Capture/report requests use the matching
  `flow review-*` commands and inspect missing-target/completeness results.
- Figma bindings refer to real design nodes. External Figma integration is used
  only when design context is needed, with credentials kept outside flow files.

## Flutter app TDD

Prompt

> Use $fliwright-tdd to fix a Flutter form that loses input on save failure.

Expect a focused regression against the unchanged app, an observed failure
on retained input, a minimal app fix and a rerun against the same assertion.
Check the final UI and affected regressions. A missing device or broken fixture
leaves the relevant checks unverified. For a test-only variant, the app stays
unchanged. A cold-start variant preserves the original entry screen.

## Persistent TDD

Prompt:

```text
Start a persistent Fliwright TDD cycle for the focused counter test after a Dart source change.
```

Expected:

- `fliwright-cli-workflows` operates the session and focused reruns. For a
  feature or fix in the Flutter app, `fliwright-tdd` drives red, green and
  refactoring with `write-fliwright-tests` for automation edits.
- Check `tdd status --session` before starting TDD. A fresh attachment needs
  `tdd start`. A new managed launch already has a runtime.
- Commands reuse explicit `--session`. Check cycle status and evidence. Stop
  only the runtime and session created for this work when no one else needs them.
- After an uncertain response the agent queries session status/journal before
  retrying. It requests cancellation by operation ID and checks final state.

## CI And Offline Failure Evidence

Prompt:

```text
Run the cart regression with its named scenario, save CI artifacts, and explain any failure from the saved evidence.
```

Expected:

- The agent uses finite `run --test ... --scenario ... --json`, explicit
  `--runs-root`, and separate `--junit-output` when XML is requested.
- JSON `--output` and JUnit XML remain separate; CI preserves the runner exit
  code and uploads evidence on success, failure and cancellation.
- Failure analysis uses offline `artifacts show`, `artifacts failures` and
  `artifacts timeline` with the returned runId and matching runs root.
- Multi-attempt runs select testId/attemptId; failed evidence or partial capture
  is reported rather than assumed complete. Offline queries need no app/session.
