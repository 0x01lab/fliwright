# Choose a test app lifecycle

Choose who starts the app and what should happen to it after the run. Use a
named `TestScenario` for the app state each attempt and retry needs.

## After a test run

Fliwright Server returns reusable apps home once after saving the evidence for
all selected tests, including failed assertions. This applies to CLI, Studio and
VS Code. The server uses the endpoint from that run. It skips cancelled runs,
empty selections, fixture-owned apps, scripts and apps scheduled to stop.

Set `lifecycle.goHome` in `fliwright.config.ts` to a project-relative module
path. Export `goHome(context: GoHomeContext)` and reuse the project's support
code. Without a hook the server uses `page.resetToHome()`. Cleanup has a
20-second deadline. Inspect `data.homeReset` for the method or failure details.
A cleanup warning preserves the test outcome and evidence. If Flutter is paused
in the debugger, continue execution before retrying.

## Shared sessions

Check [session list](commands/command-session.list.md) and `FLIWRIGHT_SESSION`
first. Without a VM URL or device pin, Fliwright Server resolves the selected
session or a unique eligible session to an endpoint for the isolated job.
Multiple matches require an explicit target. Use `--session "$SESSION_ID"`
alone to select a session. Clear any inherited session before selecting a
different VM or device. The automatic fallback below applies when no
session supplied an endpoint.

## Platform selection

Inspect `data.suites[].cases[]` in [catalog](commands/command-catalog.md). A case
declared with `test.platform('android')` has `platform: "android"`. A portable
case omits the field. `--test-name` matches Vitest titles. The declaration
determines the OS, even when the title contains no platform name.

| Runnable cases after filtering | Automatic selection for a regular Flutter run |
| --- | --- |
| Portable only | Prefer a verified app, then a free online simulator. Simulator startup requires an OS declaration. |
| One required OS, optionally with portable cases | Prefer a verified app on that OS, then a free online simulator of that OS, then boot an available `shutdown` simulator of that OS. |
| Both Android and iOS required | Split the selection into two runs with `--test` or `--test-name`. |
| All selected cases marked `disabled` | Report skipped cases without launching an app. |

For example, with only iOS online, the following Android case can start an
existing Android Virtual Device (AVD). Leave the simulator lifecycle to `run`.

```sh
fliwright catalog --json
fliwright devices list --platform android --json
fliwright run --test .fliwright/tests/navigation.test.ts --test-name 'Android back navigation' --target lib/main_fliwright.dart --json
```

`--platform` filters [devices list](commands/command-devices.list.md). Use
`--device-id` on `run` for a specific device, including a physical phone. For
an Android-required case you can pin `avd:<name>` across boots. The CLI waits
for the selected AVD's own ADB serial and boot completion. `--vm-url` pins an
existing app. An incompatible pin fails the run. With native automation enabled,
check the configured platform and device ID too. The driver checks the VM's OS.

`--target` and `--flutter-args` apply to managed launches. If the build flavor
matters, verify the running package or pin a managed device for a fresh launch.
`--self-managed-app` gives launch and cleanup to the fixture. The resolved device
ID is available to the worker as `FLIWRIGHT_RUN_DEVICE_ID` when selected.

### Verify startup and reuse

1. Capture `devices list --json` before the run. To exercise automatic startup,
   use a host with a matching `shutdown` simulator and no compatible app or free
   online simulator. Omit both pins. Check `data.device` when present, the
   actual case outcomes in `data.results`, and `data.artifacts.runId`.
2. Repeat while the simulator is online and free. On Android, compare the host
   emulator PID and start time plus the `transport_id` from `adb devices -l`
   across both runs. The same `emulator-<port>` may be assigned after a reboot.
3. If no simulator qualifies, inspect `data.diagnostics` and device states.
   An orphaned AVD registration can appear in `emulator -list-avds` as well as
   the inventory. A missing absolute target with no valid relative fallback is
   `unavailable`. An unidentified running emulator can leave other AVDs `unknown`.
   Check the configured AVD paths and ADB visibility before retrying.

## VS Code test actions

The Tests view, CodeLens, and workspace test actions read these VS Code
workspace settings.

| `fliwright.testAppStart` | `fliwright.testAppFinish` | Use it when |
| --- | --- | --- |
| `attach` (default) | `default` or `reset-home` | You want to reuse the editor's VM Service and return the app to its home route after evidence is saved. |
| `attach` | `keep-alive` | You want to inspect the final screen and keep using the same connection. |
| `build-install` | `default` or `stop-app` | You want Flutter to build, install, and run the selected entrypoint, then stop the app launched for the run. |
| `build-install` | `reset-home` or `keep-alive` | You want the editor to connect to the new app and retain its launcher. `reset-home` also navigates to the configured home route. |
| `fixture` | Controlled by the fixture | The test fixture prepares, launches, and cleans up its own app and supplies its VM Service endpoint when needed. |

- With the start setting unset, the editor can launch the app on an online simulator
  when it has no matching connection and stops that launch after the run. Only a
  selected platform-specific case can boot a simulator. Explicit `attach` keeps
  the editor connection pinned.
- Build and install requires a device. Use `fliwright.testAppDeviceId` or the
  tracked Flutter debug session's device. Set `fliwright.testAppTarget` for a
  bridge-enabled test entrypoint other than `lib/main.dart`. Use
  `fliwright.testAppFlutterArgs` for Flutter launch options.
- A retained managed launch lasts until the next managed launch or extension
  unload. Managed native Android emulator installations require `stop-app`.
- **Record After Test** reuses the connected app and preserves the final screen
  as the recording starting point.

## Finite CLI runs

| Goal | Use |
| --- | --- |
| Reuse a running app and keep its final screen | `fliwright run --vm-url "$VM_URL" --test-app-finish keep-alive --test .fliwright/tests/counter.test.ts --json` |
| Build and install, then stop the owned app | `fliwright run --device-id "$DEVICE_ID" --target test_driver/fliwright_app.dart --test .fliwright/tests/counter.test.ts --json` |
| Keep a supported managed launch alive after completion | Add `--keep-app-alive` to the managed run. The CLI detaches its launcher and exits. Check the app's live endpoint before follow-up interaction. |
| Start through a fixture, including a cold-start case | `fliwright run --self-managed-app --device-id "$DEVICE_ID" --test .fliwright/tests/startup.test.ts --json` |

The VS Code settings apply to editor test actions. For a shell invocation,
use the corresponding CLI flags. [Run command](commands/command-run.md) ·
[App interaction](commands/command-app.interact.md)
