# Fliwright

![Fliwright — See. Adapt. Test. Repeat.](https://raw.githubusercontent.com/0x01lab/fliwright/main/packages/fliwright-vscode/media/brand/banner.png)

Flutter automation inside VS Code.

Fliwright uses the shared local Fliwright Server for app automation,
test recording, local API mocks, failure context, traces, and Riverpod state
inspection in one native VS Code sidebar.

## Features

- Connect to a local Flutter app through the VM Service.
- Discover and run Fliwright TypeScript scripts and Vitest E2E tests.
- Record device interactions into editable TypeScript test code.
- Apply and clear local API mock rules from `.fliwright/mocks`.
- Search **Mock APIs** using the toolbar magnifier or **Fliwright: Search Mock APIs**.
  Filter by method, path, API name or rule name, ignoring case; combine keywords
  such as `POST accounts`. Results update while typing. Press Enter to keep the
  filter or Escape to cancel. Use **Clear Mock API Search** or click the search
  summary row to clear the search. Reloading configs preserves the filter;
  applying default mocks still uses the complete config set.
- Toggle the **Show Only Active Mock Rules** filter button in the **Mock APIs**
  toolbar to show active rules and hide API groups without active rules. The button
  stays selected while enabled and combines with search. Enabling it refreshes
  active routes from the connected app, including routes applied by CLI or scripts.
  Toggle it off to show all rules again. Local rule definitions alone are not active routes.
- Generate and fill form data from `.fliwright/forms` rules.
- Inspect screenshots, run history, failure context, and traces.
- Use **Take Long App Screenshot** (expand icon beside the camera in the Devices toolbar) to preview vertical scroll content as one PNG. The preview scrolls vertically and the app's original scroll position is restored. Capture requires one visible, non-reversed vertical scroll view; nested scrolling and sticky headers are unsupported.
- Long capture isolates the scroll viewport's painted content, so floating bottom tabs and other sibling overlays are excluded without leaving gaps in the list. Ordinary viewport screenshots still include them.
- Long screenshots require the updated `fliwright_bridge` to be loaded in the running Flutter app; installing the VSIX alone does not update it. Hot reload or relaunch the app after updating the bridge. Capturing scrolls the live viewport, so brief visible jumps are expected; an outdated bridge is rejected before scrolling.
- List, read, watch, copy, and override Riverpod providers exposed by the
  Fliwright bridge.

## Requirements

- A Flutter app with `fliwright_bridge` initialized in a debug or test
  entrypoint.
- A connected project session, a reachable Flutter VM Service URL, or a
  locally running app on a common Flutter debug port.
- TypeScript Fliwright packages installed in the workspace when running tests or
  automation scripts.

Mock files are JSON-only. Legacy YAML mock files are not supported.

## Shared sessions

At startup in a trusted window, the extension connects to Fliwright Server or
starts the installed copy. Studio and the extension share one installation
under `~/.fliwright/runtime/current` and can use an existing global npm CLI.
If prompted, choose **Install from Folder…** and select a trusted, extracted
`FliwrightServer` directory. Use **Install from npm** when a compatible
`@fliwright/cli` (0.1.2 or later) is published. Both options start the server
after installation. Run **Fliwright: Set Up Fliwright Server** to retry.

Startup checks the running release and revision against the installed Server
and the version required by the client. Use **Fliwright: Check Server Version**
in the Command Palette or **Check Server Version…** in Studio’s app menu.
When the local versions are compatible, a manual release check also queries
the configured npm registry. Development builds skip the registry check.

Choose **Upgrade from Folder…** and select the extracted `FliwrightServer`
directory, or choose **Upgrade from npm** if the required release is available.
The installer checks the version and protocol before switching installations.
If a newer build is already installed, finish tasks and release retained
sessions, then check again to switch the running Server. You can defer the
upgrade and keep using the features supported by the running version.

For development, run `pnpm --filter @fliwright/cli... build` in the repository.
The extension development host and Studio Debug prefer that checkout and
share `~/.fliwright/server/development`. To use the same mode with packaged
clients or the CLI, launch them with `FLIWRIGHT_SERVER_CLI` set to the absolute
path of `packages/fliwright-cli/dist/index.js`. An explicit `FLIWRIGHT_SERVER_DIR`
overrides either socket directory. Run `pnpm server:package` to build
`build/FliwrightServer.zip` separately from the app and VSIX.

CLI and Studio can use the same project session. When several apps are connected, choose the
intended device and app. Disconnecting the editor detaches its client and
leaves the shared session available. Closing that session from the CLI
affects other clients too.

From the Flutter project root, use `fliwright server status --json` to check
the service and `fliwright session list --json` to identify the connection.
Use `fliwright app snapshot --session "$SESSION_ID" --json` to inspect that app.
If another client controls a task, coordinate with it before changing the
app or finishing a recording.

## Running Scripts

Put runnable automation scripts under `.fliwright/scripts/`, for example:

```text
.fliwright/scripts/auto-register-fill.mjs
```

Start the Flutter app with the Fliwright bridge enabled, then connect the VS Code
extension from the `Devices` view or let it auto-discover the VM Service. The
`Scripts` view lists discovered scripts. Select one and click the inline Run
action, or use `Fliwright: Run Script`.

The script process receives both `FLIWRIGHT_VM_SERVICE_URL` and
`FLIWRIGHT_VM_URL` from the connected session. Runtime stdout/stderr is streamed
to the `Fliwright` output channel, and the final pass/fail result is added to
the `Runs` view.

## Discovering Tests

The **Tests** file list reuses the project's imported configuration across
activation and editor views, and combines concurrent list requests into one
initialization. Source changes invalidate that configuration before the
debounced refresh; environment and editor overrides are read on every request.

Expand a file in the **Tests** view to collect its cases through Vitest in a
separate process. Discovery shares the CLI/Cloud catalog implementation and
supports `test.scenario(...)`, parameterized cases, imported data and generated
titles. Collection needs a trusted workspace and its installed Vitest; it does
not need a running Flutter app. Scenario names must be declared in the project.

Collection loads module-level code but does not run test bodies, hooks or app
fixtures. Results are cached until refresh or a source/configuration change.
File expansions arriving together are batched (up to 32 files) into one Vitest
context; only one collection process runs at a time. Listing cases skips Mock
catalog scanning. Build output, coverage and Fliwright run/cache artifacts do
not invalidate the cache, and completed runs refresh statuses without collecting
again. Refresh cancels pending work, and each batch has a 30-second deadline. Failures appear below the file and in the
**Fliwright** output channel. Use the file's Refresh action to retry.

### Test app lifecycle

Tests view, CodeLens, and workspace test runs use the same workspace settings.
With `fliwright.testAppStart` unset, the editor prefers a compatible connection.
If it needs to launch the app, it looks for a free online simulator and stops
the launched app after the run. Only a selected platform requirement such as
`test.platform('android')` allows it to boot a simulator of that OS. Run Android
and iOS cases separately. Setting `attach` explicitly pins the editor connection.

Connect the extension to the running Flutter VM Service before running an app
test with `attach`. Fliwright Server returns the tested app home once after saving
evidence, even when an assertion fails. CLI, Studio and VS Code share this
behavior. Switching editor connections leaves the new app untouched. The CLI
option --test-app-finish keep-alive preserves the final screen.

| `fliwright.testAppStart` | `fliwright.testAppFinish` | Behavior |
| --- | --- | --- |
| `attach` | `default` or `reset-home` | Reuse the connected app and return to its home route. |
| `attach` | `keep-alive` | Reuse the connected app and leave it on the final screen. |
| `build-install` | `default` or `stop-app` | Build, install and start the app, then stop that launch. |
| `build-install` | `reset-home` or `keep-alive` | Retain the launched app and connect the editor to its VM Service. `reset-home` also returns it to the configured home route. |
| `fixture` | Fixture-defined | Let the test fixture acquire and clean up its own app. |

For custom home navigation, declare a project hook in `fliwright.config.ts`.

```ts
import { defineConfig } from '@fliwright/cli';

export default defineConfig({
  lifecycle: { goHome: './.fliwright/support/go-home.ts' },
});
```

Export a named `goHome` function from that module. Reuse the project's support
code to dismiss dialogs and verify that the home screen is ready.

```ts
import type { GoHomeContext } from '@fliwright/cli';

export async function goHome({ page, signal }: GoHomeContext) {
  signal.throwIfAborted();
  await page.resetToHome({ homeRoute: '/home' });
}
```

Fliwright Server calls the hook once after the run, using the attached driver,
page, mock runtime, logger and abort signal. The hook shares a 20-second reset
deadline. Keep the borrowed connection open and await all navigation. If the
hook fails, the editor shows a warning and preserves the test results. Without
a hook, the server calls `page.resetToHome()` with its default route `/`.

This workspace configuration builds a test entrypoint for each run and
runs the same home workflow afterward. Set `fliwright.testAppDeviceId`
locally if the extension cannot identify the device from the connected Flutter
debug session.

```json
{
  "fliwright.testAppStart": "build-install",
  "fliwright.testAppFinish": "reset-home",
  "fliwright.testAppTarget": "test_driver/fliwright_app.dart"
}
```

Set `fliwright.testAppDeviceId` for `build-install` and device-specific fixtures,
or use the device associated with the connected Flutter debug session. The managed
Flutter entrypoint defaults to `lib/main.dart`.
Pass Flutter launch options such as `--flavor` through `fliwright.testAppFlutterArgs`.
A retained managed launch stays available until
the next managed launch or until VS Code unloads the extension. Managed native
Android emulator installations require `stop-app`. **Record After Test** uses
the connected app and preserves the final screen for recording.

### Test reports

Right-click a test case and select **Fliwright: Generate Test Report** to create
an offline HTML report from saved results. Select the run and output file; the
report includes all tests in that run and opens in your browser. This does not
rerun tests or require a connected app or AI provider. Failed and incomplete
runs retain their errors and evidence gaps. A saved `test-plan.json` or
`release-review.review.json` in the selected run is reused for release review;
missing plans or build details remain release blockers.

The Run Viewer toolbar also has a **Generate Report** button. It uses the
displayed run (including when viewing a retry), so only the save location is
requested. The report covers the entire run, and generation is disabled while
the run is still running or a report is being generated. The offline report uses
Cloud’s pass-rate chart, result filters and expandable case details. The first
failure opens automatically. Select a screenshot in the steps table or gallery
to enlarge it. Print / PDF keeps the current filters and expanded details.

For readable steps, use the `flow` fixture and group related actions and checks
inside `await flow.step(title, async () => { ... })`. Describe what the user does
and what should happen. Cloud and offline reports use the saved titles and show
individual actions and assertions on expansion. Rerun edited tests to record new
titles. Runs without named steps retain their recorded operations.

## Recording Tests

1. Start the Flutter app with `FliwrightBridge.init()` enabled and connect the extension to the VM Service.
2. Run `Fliwright: Start Recording` from the Command Palette, Runs view, status bar, or CodeLens, then enter a generated test name.
3. Interact with the app on the device or simulator.
4. Run `Fliwright: Stop Recording` to preview the generated TypeScript test.
5. Choose `Insert Test`, then save the result as a new test file or insert it at the active editor cursor.

Recording requires the running app to expose the bridge recording extensions (`ext.fliwright.startRecording`, `ext.fliwright.stopRecording`, and `ext.fliwright.hitTest`). If those extensions are unavailable, the command returns to the connected idle state and shows the VM Service error in the Fliwright output channel.

## Riverpod Setup

Use the Riverpod observer adapter in a debug or test entrypoint. This keeps
business provider definitions unchanged and avoids a hard Riverpod dependency in
the base bridge package.

```dart
import 'package:fliwright_bridge/fliwright_bridge.dart';
import 'package:fliwright_bridge_riverpod/fliwright_bridge_riverpod.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

void main() {
  FliwrightBridge.init();

  runApp(ProviderScope(
    observers: kDebugMode ? const [FliwrightRiverpodObserver()] : const [],
    child: const MyApp(),
  ));
}
```

If the app creates its own `ProviderContainer` and uses
`UncontrolledProviderScope`, attach the observer to that container:

```dart
final container = ProviderContainer(
  observers: kDebugMode ? const [FliwrightRiverpodObserver()] : const [],
);

runApp(
  UncontrolledProviderScope(container: container, child: const MyApp()),
);
```

Observer-only providers support list, read, and watch. Override requires an
explicit writable registration:

```dart
registerFliwrightWritableProvider(
  'counterProvider',
  (value) {
    final next = value as int;
    ref.read(counterProvider.notifier).state = next;
    return next;
  },
);
```

## Development

```bash
pnpm --filter fliwright-vscode build
pnpm --filter fliwright-vscode lint
pnpm --filter fliwright-vscode test
pnpm --filter fliwright-vscode test:integration
```

Open `packages/fliwright-vscode` in VS Code or launch an Extension Development Host using this package as the extension root.

## Local Packaging

```bash
pnpm --filter fliwright-vscode package
```

The package script builds the extension and invokes the repository-managed
`@vscode/vsce` binary, so generated `dist/` output does not need to be committed.

Run the full release gate before publishing:

```bash
pnpm --filter fliwright-vscode verify:release
```

Publishing runs from the matching `vscode-v<version>` tag in GitHub Actions.
Before the first tag, configure a Marketplace Trusted Publishing policy for
`0x01lab/fliwright` and `release-vscode.yml`; the workflow publishes with OIDC
and does not require a PAT secret.

Release checklist:

- Run `pnpm --filter fliwright-vscode lint`.
- Run `pnpm --filter fliwright-vscode test`.
- Run `pnpm --filter fliwright-vscode build`.
- Run `pnpm --filter fliwright-vscode test:integration` in a local VS Code-capable environment.
- Run `pnpm --filter fliwright-vscode package` and `pnpm --filter fliwright-vscode test:vsix` to install and test the generated VSIX in an isolated VS Code profile.
- Bump `package.json` and `CHANGELOG.md` together, then push a matching
  `vscode-v<version>` tag to trigger the GitHub Marketplace release workflow.
- Start `examples/riverpod_demo` through a Fliwright bridge entrypoint, connect from VS Code, refresh State, read `counterProvider`, watch it, tap Increment, verify the value updates, then override `counterProvider` with `2`.
- Publish only after Marketplace metadata, the Trusted Publishing policy, and manual smoke testing are complete.

## Support Settings

Declare project-specific support parameters in `.fliwright/support/` with `defineSupportSettings` from `@fliwright/core`. Register the declaration in `fliwright.config.ts`.

```ts
// .fliwright/support/navigation-settings.ts
import { defineSupportSettings } from '@fliwright/core';

export const navigationSettings = defineSupportSettings({
  id: 'navigation',
  title: 'Navigation',
  fields: {
    homeRoute: { type: 'string', label: 'Home route', default: '/home', env: 'APP_HOME_ROUTE' },
  },
});
```

```ts
// fliwright.config.ts
import { defineConfig } from '@fliwright/cli';
import { navigationSettings } from './.fliwright/support/navigation-settings.js';

export default defineConfig({ supportSettings: [navigationSettings] });
```

Open **Fliwright → Support Settings**, select a project and support, and save the form. The panel renders `string`, `number`, `boolean`, and `select` fields. Use **Reset** and **Save** to clear a local value. The support reads the typed values when it runs.

```ts
const { homeRoute } = await readSupportSettings(navigationSettings);
```

Import `readSupportSettings` from `@fliwright/core`. Resolution uses explicit `overrides`, the declared environment variable, the saved local value, then the declaration default. Values live under the current user's Fliwright runtime root, partitioned by project and support. Use environment variables for credentials.

## Shared project assets and local runtime data

Commit authored `.fliwright/tests`, `scripts`, `mocks`, `forms`, `flows`, and
support modules with the project configuration. Runs, screenshots, traces,
caches, raw recordings, review evidence and VM Service metadata default to
`~/.fliwright/<project-path>/` outside the working tree. The identifier is the
complete project path with `/` and `\` replaced by `-`, including the leading
`-` for a Unix absolute path.

For `/Users/alice/app`, the local partition is `~/.fliwright/-Users-alice-app/`:

| Area | Default location |
| --- | --- |
| Run history and test status | `runs/` |
| Reusable caches and inspection captures | `cache/` |
| Raw recording manifests and frame images | `recordings/` |
| Design review captures and reports | `reviews/` |
| VM Service metadata and TDD status | `runtime/` |
| CLI session journals | `sessions/` |
| Temporary script runner configuration | `tmp/` |

Set `FLIWRIGHT_RUNTIME_ROOT` to override this project partition. Existing
`fliwright.config.ts` settings `runsRoot`, `cacheRoot`, and `paths.recordings`
continue to override their individual areas. Absolute paths, project-relative
paths and `~/` are supported; invocation options override environment settings,
which override project configuration. Shared Flow files store target test paths
relative to the project; their recording screenshots remain local.

Existing project-local artifacts are preserved. They are not moved, merged or
deleted automatically. Point `runsRoot` at an old directory to inspect its runs.
Remove explicit `.fliwright/runs` / `.fliwright/cache` / `.fliwright/recordings`
settings to adopt the new defaults. An unwritable local directory reports an
error instead of silently writing runtime data back into the project.

Local CLI tests and GitLab Item acceptance should use the same project run root
as the extension. Keep Item plans, bindings, coverage and report summaries under
`.fliwright/test-plans/<iid>/` and link the returned run ID and artifact paths.
`run --output <path>` changes only the JSON report destination. A `--runs-root`
override applies to that CLI invocation; the Run Viewer does not discover it
unless the same root is configured for the workspace. CI can still use an
explicit artifact root for upload.
