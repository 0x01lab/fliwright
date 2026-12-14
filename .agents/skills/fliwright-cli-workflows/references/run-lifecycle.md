# Choose a test app lifecycle

Choose who starts the app and what should happen to it after the run. Use a
named `TestScenario` for the app state each attempt and retry needs. The editor
applies the selected finish action after the run.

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

- Set `fliwright.testAppHomeRoute` if the app's home route differs from `/`.
  Use a route supported by the app's Flutter bridge.
- Build and install requires a device. Use `fliwright.testAppDeviceId` or the
  tracked Flutter debug session's device. Set `fliwright.testAppTarget` for a
  bridge-enabled test entrypoint other than `lib/main.dart`. Use
  `fliwright.testAppFlutterArgs` for Flutter launch options.
- A retained managed launch lasts until the next managed launch or extension
  unload. Managed native Android emulator installations require `stop-app`.
- **Record After Test** reuses the connected app and preserves the final screen
  as the recording starting point.
- When an attached run finishes, the extension resets through the same
  connection if it is still active. A home reset warning is separate from the
  test result and its saved evidence.

## Finite CLI runs

| Goal | Use |
| --- | --- |
| Reuse a running app and keep its final screen | `fliwright run --vm-url "$VM_URL" --test .fliwright/tests/counter.test.ts --json` |
| Build and install, then stop the owned app | `fliwright run --device-id "$DEVICE_ID" --target test_driver/fliwright_app.dart --test .fliwright/tests/counter.test.ts --json` |
| Keep a supported managed launch alive after completion | Add `--keep-app-alive` to the managed run. The CLI detaches its launcher and exits. Check the app's live endpoint before follow-up interaction. |
| Start through a fixture, including a cold-start case | `fliwright run --self-managed-app --device-id "$DEVICE_ID" --test .fliwright/tests/startup.test.ts --json` |

An attached CLI run releases its own connection and leaves the app on the final
screen. When the task calls for returning to `/home`, preserve the run
result and evidence first, then explicitly request the reset on the same app.

```sh
fliwright app interact navigate --vm-url "$VM_URL" --navigation-action resetToHome --home-route /home --json
```

The VS Code settings apply to editor test actions. For a shell invocation,
use the corresponding CLI flags. [Run command](commands/command-run.md) ·
[App interaction](commands/command-app.interact.md)
