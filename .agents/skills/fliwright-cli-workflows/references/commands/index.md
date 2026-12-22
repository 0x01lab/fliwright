---
purpose: Progressive CLI command routing for Skills
---

# Fliwright CLI command index

130 commands, one page per leaf command. Read [common conventions](./common.md) once, then open only the relevant command pages. Parameters and schemas are generated from the command registry; semantic guidance is maintained with the CLI package.

## Choose a workflow

| Task | Start with | Next |
| --- | --- | --- |
| Set up a project | [init](./command-init.md) | [doctor](./command-doctor.md) |
| Select Android or iOS and verify simulator reuse | [catalog](./command-catalog.md), [devices list](./command-devices.list.md) | [platform selection](../run-lifecycle.md#platform-selection), [run](./command-run.md) |
| Run CI and collect evidence | [run](./command-run.md) | [failures](./command-artifacts.failures.md), [export](./command-artifacts.export.md) |
| Check the shared local server | [server status](./command-server.status.md) | [activity](./command-server.activity.md), [start](./command-server.start.md), [stop](./command-server.stop.md) |
| Select a project session | [session list](./command-session.list.md) | [open](./command-session.open.md), [status](./command-session.status.md) |
| Inspect and operate the app | [snapshot](./command-app.snapshot.md) | [find](./command-app.find.md), [interact](./command-app.interact.md) |
| Prepare repeatable state | [scenario list](./command-scenario.list.md) | [resolve](./command-scenario.resolve.md), [apply](./command-scenario.apply.md) |
| Set Mock state from natural language | [mock list](./command-mock.list.md) | [apply](./command-mock.apply.md), [status](./command-mock.status.md), [calls](./command-mock.calls.md) |
| Investigate failed attempts | [artifacts show](./command-artifacts.show.md) | [timeline](./command-artifacts.timeline.md), [diagnose](./command-artifacts.diagnose.md) |
| Capture a human demonstration | [record](./command-record.md) | [finish a detached recording](./command-recording.finish.md), [flow get](./command-flow.get.md), [run](./command-run.md) |
| Inspect a UI change | [visual review](../visual-review.md) | [screenshot](./command-app.screenshot.md) |
| Maintain a page map | [page exploration](../../../fliwright-exploration/SKILL.md) | [initialize](./command-explore.notebook.init.md), [resume](./command-explore.notebook.status.md), [visit](./command-explore.notebook.visit.md) |
| Compare a Flow to Figma | [review bundle](./command-flow.review-bundle.md) | [runtime capture](./command-flow.review-capture-runtime.md), [Figma capture](./command-flow.review-capture-figma.md), [report](./command-flow.review-report.md) |
| Author a behavior test | [write-fliwright-tests](../../../write-fliwright-tests/SKILL.md) | [Flutter app TDD](../../../fliwright-tdd/SKILL.md), then [focus](./command-tdd.focus.md) and [cycle](./command-tdd.cycle.md) |
| Develop with persistent TDD | [TDD execution](../tdd.md), [session open](./command-session.open.md) | [start](./command-tdd.start.md), [focus](./command-tdd.focus.md), [cycle](./command-tdd.cycle.md), [stop](./command-tdd.stop.md), [close](./command-session.close.md) |
| Recover/cancel uncertain work | [session status](./command-session.status.md) | [cancel](./command-session.cancel.md) |

## Discover commands and prepare a project

| Command | Purpose |
| --- | --- |
| [schema](./command-schema.md) | Discover available commands or inspect one command’s machine contract. |
| [init](./command-init.md) | Initialize project dependencies, Flutter bridge scaffolding and optional project-local Codex Skills. |
| [doctor](./command-doctor.md) | Check local tooling, configuration and the Flutter automation connection. |
| [devices list](./command-devices.list.md) | Discover local iOS and Android physical devices and simulators without a running app. |

## Run tests and scripts in CI

| Command | Purpose |
| --- | --- |
| [run](./command-run.md) | Run selected Vitest automation tests and save canonical run evidence. |
| [script](./command-script.md) | Execute one automation script through the same runner and evidence pipeline as run. |
| [recording finish](./command-recording.finish.md) | Finish a shared recording and publish its Flow. |
| [record](./command-record.md) | Capture user interactions and produce recording, flow and automation draft evidence. |

## Discover project tests without connecting to an app

| Command | Purpose |
| --- | --- |
| [catalog](./command-catalog.md) | Collect configured suite files, named scenarios and dynamically registered Vitest cases without starting Flutter or running test/hook bodies. |

## Analyze a trusted Flutter project

| Command | Purpose |
| --- | --- |
| [discover index](./command-discover.index.md) | Index project Dart callback bindings and branch candidates. |

## Inspect and interact with a running app

| Command | Purpose |
| --- | --- |
| [app status](./command-app.status.md) | Verify a live app connection and read its Dart SDK identity. |
| [app observe](./command-app.observe.md) | List current UI candidates, optionally filtered by role. |
| [app discover](./command-app.discover.md) | Read Flutter interaction capabilities and record local Discovery Overlay proposals. |
| [app snapshot](./command-app.snapshot.md) | Capture the app’s readable widget snapshot and opaque interaction refs. |
| [app find](./command-app.find.md) | Find snapshot refs matching text, Key, semantics, role or widget type. |
| [app source-map](./command-app.source-map.md) | Map current UI elements back to Flutter source locations. |
| [app diagnostics](./command-app.diagnostics.md) | Read, subscribe to or clear buffered app diagnostic events. |
| [app reload](./command-app.reload.md) | Hot reload Dart code and capture the resulting UI and diagnostics. |
| [app screenshot](./command-app.screenshot.md) | Save a viewport screenshot or a stitched vertical long PNG. |
| [app debug-snapshot](./command-app.debug-snapshot.md) | Collect a structural snapshot plus independent debug evidence channels. |
| [app interact](./command-app.interact.md) | Perform one tap, text entry, navigation, wait, drag or extended action. |
| [app configurations](./command-app.configurations.md) | List Dart launch configurations. |
| [app launch](./command-app.launch.md) | Start a Flutter app on a device. |
| [app list](./command-app.list.md) | Inspect managed Flutter apps. |
| [app hot-reload](./command-app.hot-reload.md) | Reload Dart sources in a managed app. |
| [app hot-restart](./command-app.hot-restart.md) | Hot restart a managed Flutter app. |
| [app stop](./command-app.stop.md) | Stop one managed Flutter app. |

## Build and review the local Living App Map

| Command | Purpose |
| --- | --- |
| [map impact](./command-map.impact.md) | Trace changed Dart declarations into the reviewed map. |
| [map refresh](./command-map.refresh.md) | Observe the current surface without navigating. |
| [map status](./command-map.status.md) | Inspect the current map and local evidence. |
| [map coverage](./command-map.coverage.md) | Inspect versioned local coverage. |
| [map evidence](./command-map.evidence.md) | Read local evidence by ID. |
| [map summary](./command-map.summary.md) | Count projected definitions and local evidence. |
| [map surfaces](./command-map.surfaces.md) | List surfaces by stable ID. |
| [map changes](./command-map.changes.md) | Inspect proposals in the local Discovery Overlay. |
| [map rebuild](./command-map.rebuild.md) | Rebuild the local projection and optionally import a Trace. |
| [map path](./command-map.path.md) | Find a shortest locally observed route. |
| [map history](./command-map.history.md) | Trace a surface through local Git commits. |
| [map diff](./command-map.diff.md) | Compare Git map definitions by stable ID. |
| [map discard](./command-map.discard.md) | Discard selected pending proposals. |
| [map apply](./command-map.apply.md) | Preview selected definitions or approve a saved preview. |
| [map plan](./command-map.plan.md) | Compare a reviewed source plan with actual Robot observations. |

## Record page visits and control Robot exploration

| Command | Purpose |
| --- | --- |
| [explore notebook device](./command-explore.notebook.device.md) | Pin a project capture device. |
| [explore notebook list](./command-explore.notebook.list.md) | Find notebooks for the current project. |
| [explore notebook init](./command-explore.notebook.init.md) | Create an empty agent map. |
| [explore notebook discover](./command-explore.notebook.discover.md) | Register a pending page. |
| [explore notebook events](./command-explore.notebook.events.md) | Read committed exploration events. |
| [explore notebook control](./command-explore.notebook.control.md) | Change exploration state. |
| [explore notebook status](./command-explore.notebook.status.md) | Read progress and remaining pages. |
| [explore notebook graph](./command-explore.notebook.graph.md) | Inspect navigation and resource relationships. |
| [explore notebook resource](./command-explore.notebook.resource.md) | Link an external reference to notebook nodes. |
| [explore notebook link](./command-explore.notebook.link.md) | Declare a page relationship. |
| [explore notebook focus](./command-explore.notebook.focus.md) | Show the current target on the Studio map. |
| [explore notebook visit](./command-explore.notebook.visit.md) | Save an observed screen and its PNG. |
| [explore notebook block](./command-explore.notebook.block.md) | Mark unvisited static routes as blocked. |
| [explore notebook path](./command-explore.notebook.path.md) | Read recorded steps up to a visit. |
| [explore notebook report](./command-explore.notebook.report.md) | Generate an offline HTML exploration report. |
| [explore check-agent](./command-explore.check-agent.md) | Check a specified Agent with one synthetic task. |
| [explore plan](./command-explore.plan.md) | Build a page and entry inventory from trusted Dart sources. |
| [explore handoff](./command-explore.handoff.md) | Prepare a local source exploration prompt. |
| [explore path](./command-explore.path.md) | Verify one ordered sequence of source entry IDs. |
| [explore delegate](./command-explore.delegate.md) | Give one Codex invocation the exploration goal, Skill and source map. |
| [explore review](./command-explore.review.md) | Ask the configured Agent to review one batch and save a new source plan. |
| [explore start](./command-explore.start.md) | Start local Robot, Hybrid or Agent exploration in a named scenario. |
| [explore replay](./command-explore.replay.md) | Replay a locally observed route to a surface. |
| [explore status](./command-explore.status.md) | Read a Robot task snapshot. |
| [explore pause](./command-explore.pause.md) | Pause a Robot task. |
| [explore resume](./command-explore.resume.md) | Resume a paused Robot task. |
| [explore stop](./command-explore.stop.md) | Cancel a Robot task. |

## Inspect native UI and prepare the XCTest Runner

Start with [native workflows](../native.md) for platform configuration, managed/attach runs, capability limits and recovery. Individual command schemas follow below.

| Command | Purpose |
| --- | --- |
| [native recovery inspect](./command-native.recovery.inspect.md) | Read the selected device’s local lease, quarantine and recovery evidence without modifying it. |
| [native recovery verify](./command-native.recovery.verify.md) | Compare an abandoned XCTest Runner journal with the selected iOS Simulator boot generation and launchd identity. |
| [native recovery restore](./command-native.recovery.restore.md) | Restore the exact isolated resource recorded for an abandoned iOS Simulator or Android Emulator lease. |
| [native doctor](./command-native.doctor.md) | Inspect the explicitly selected native device, installed target and platform prerequisites without starting a Runner. |
| [native snapshot](./command-native.snapshot.md) | Capture an explicitly selected device’s native UI hierarchy using ADB or the owned XCTest Runner. |
| [native prepare](./command-native.prepare.md) | Explicitly build or reuse the unsigned iOS Simulator XCTest Runner in the local build cache. |

## Prepare a named app baseline

| Command | Purpose |
| --- | --- |
| [scenario list](./command-scenario.list.md) | List named scenarios declared in project configuration. |
| [scenario resolve](./command-scenario.resolve.md) | Resolve one named composed scenario without applying it. |
| [scenario apply](./command-scenario.apply.md) | Apply a named composed baseline to the connected app. |
| [scenario reset](./command-scenario.reset.md) | Reapply a named baseline to restore its declared state. |

## Select HTTP response scenarios and inspect calls

| Command | Purpose |
| --- | --- |
| [mock list](./command-mock.list.md) | List locally available HTTP endpoints and named response rules. |
| [mock status](./command-mock.status.md) | Compare local rule definitions with active Flutter routes and captured HTTP calls. |
| [mock calls](./command-mock.calls.md) | Read captured Flutter HTTP calls, optionally filtered by endpoint and method. |
| [mock apply](./command-mock.apply.md) | Install one named local mock response rule into Flutter. |
| [mock clear-calls](./command-mock.clear-calls.md) | Clear captured HTTP call history while keeping mock routes. |
| [mock reset](./command-mock.reset.md) | Remove Flutter mock routes, clear call history and enable passthrough. |
| [mock start](./command-mock.start.md) | Run a foreground local HTTP mock controller from the rule directory. |

## Investigate saved evidence without an app

| Command | Purpose |
| --- | --- |
| [artifacts show](./command-artifacts.show.md) | Read a saved run report, manifest and the available run list. |
| [artifacts export](./command-artifacts.export.md) | Export a saved run and its referenced evidence to a directory. |
| [artifacts report](./command-artifacts.report.md) | Generate an offline App release test review report grouped by GitLab Item. |
| [artifacts failures](./command-artifacts.failures.md) | Extract saved assertion failures and runner errors from a run. |
| [artifacts timeline](./command-artifacts.timeline.md) | Read a saved attempt timeline or inspect one node and its neighbors. |
| [artifacts diagnose](./command-artifacts.diagnose.md) | Request optional AI diagnosis of a saved or explicitly supplied agent-visible failure. |

## Inspect flows and compare runtime with Figma

| Command | Purpose |
| --- | --- |
| [flow list](./command-flow.list.md) | List readable flow documents saved under .fliwright/flows. |
| [flow get](./command-flow.get.md) | Read one complete flow document. |
| [flow bind-figma](./command-flow.bind-figma.md) | Bind one flow node to a Figma file/node and optional code component. |
| [flow agent-spec](./command-flow.agent-spec.md) | Convert a saved flow into a compact specification for agent reasoning. |
| [flow clean](./command-flow.clean.md) | Plan or apply AI-assisted cleanup of a flow document. |
| [flow review-plan](./command-flow.review-plan.md) | Derive design review targets and tolerances without capturing images. |
| [flow review-bundle](./command-flow.review-bundle.md) | Write a review bundle with target tasks, artifact locations and capture instructions. |
| [flow review-capture-figma](./command-flow.review-capture-figma.md) | Download Figma target screenshots and save a capture manifest through the REST provider. |
| [flow review-report](./command-flow.review-report.md) | Compare runtime/Figma evidence and write the design review report. |
| [flow generate-test](./command-flow.generate-test.md) | Generate a TypeScript test skeleton from a saved flow. |
| [flow validate](./command-flow.validate.md) | Validate flow structure and report design/code/runtime binding issues. |
| [flow review-capture-runtime](./command-flow.review-capture-runtime.md) | Navigate review target routes and save runtime screenshots plus a capture manifest. |
| [flow review-run](./command-flow.review-run.md) | Build a bundle, capture runtime and Figma screenshots, then write a review report. |

## Generate test drafts from source or snapshots

| Command | Purpose |
| --- | --- |
| [generate-test](./command-generate-test.md) | Generate a test draft from Flutter source, a snapshot or an observed path. |

## Iterate on a focused test

| Command | Purpose |
| --- | --- |
| [tdd start](./command-tdd.start.md) | Start a persistent TDD runtime inside an existing connection session. |
| [tdd status](./command-tdd.status.md) | Read TDD status from a live session or the saved local status file. |
| [tdd focus](./command-tdd.focus.md) | Select the file and optional test name for persistent TDD cycles. |
| [tdd cycle](./command-tdd.cycle.md) | Sync the app, restore test state and rerun a focused test once. |
| [tdd reconnect](./command-tdd.reconnect.md) | Reconnect the persistent TDD runtime and refresh its host app connection. |
| [tdd sync](./command-tdd.sync.md) | Apply an explicit app synchronization level without running tests. |
| [tdd scenario](./command-tdd.scenario.md) | Select the named scenario used by subsequent focused test attempts. |
| [tdd stop](./command-tdd.stop.md) | Stop the persistent TDD runtime while leaving the connection worker available. |

## Manage a self-hosted Cloud on macOS

| Command | Purpose |
| --- | --- |
| [cloud start](./command-cloud.start.md) | Install and start Cloud in the background. |
| [cloud status](./command-cloud.status.md) | Check the managed cloud. |
| [cloud stop](./command-cloud.stop.md) | Stop the managed cloud. |

## Manage a paired Cloud Worker on macOS

| Command | Purpose |
| --- | --- |
| [worker start](./command-worker.start.md) | Install and connect a background Worker. |
| [worker status](./command-worker.status.md) | Check the managed worker. |
| [worker stop](./command-worker.stop.md) | Stop the managed worker. |

## Manage the shared local server

| Command | Purpose |
| --- | --- |
| [server start](./command-server.start.md) | Start or reuse the shared local server. |
| [server status](./command-server.status.md) | Probe the shared local server. |
| [server stop](./command-server.stop.md) | Stop an idle shared server. |
| [server activity](./command-server.activity.md) | Follow connected apps and test runs. |

## Manage a reusable local connection

| Command | Purpose |
| --- | --- |
| [session open](./command-session.open.md) | Reuse a project session or connect a Flutter app. |
| [session list](./command-session.list.md) | List sessions for the current project. |
| [session status](./command-session.status.md) | Read session state or one operation journal entry. |
| [session close](./command-session.close.md) | Release a project session and its owned resources. |
| [session reconnect](./command-session.reconnect.md) | Refresh the session’s app connection after queued work settles. |
| [session cancel](./command-session.cancel.md) | Request cancellation of one active or queued session operation. |
