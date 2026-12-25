# Fliwright Troubleshooting

## Check the local server and the project separately

Run `fliwright server status --json` for a passive probe. A stopped server is
normal before first use. Project commands start it on demand. To verify startup
explicitly, use `fliwright server start --json` and check `data.instanceId` and
`data.serverVersion`. A ready server can have zero Flutter connections.

| Symptom | Next action |
| --- | --- |
| CLI and editor show different sessions | Check the user account, project root, `FLIWRIGHT_SERVER_DIR` and `FLIWRIGHT_RUNTIME_ROOT`. Run `fliwright session list --json` from the same project. |
| `INVALID_SERVER_DIRECTORY` | Use a private directory owned by the current user with mode `0700`. The default is `~/.fliwright/server/default`. |
| `SESSION_AMBIGUOUS` | Select the intended connected app from `data.sessions[]` with `--session`. |
| `SESSION_UNAVAILABLE` | Check the session list and inherited `FLIWRIGHT_SESSION`. Verify the running app before opening a replacement. |
| `RESOURCE_BUSY` | Inspect `session status --session "$SESSION_ID" --json` for active tasks and operations. Coordinate with the controller. |
| `SERVER_BUSY` | Check `activeCount` and `retainedCount` across projects. Wait for in-flight work and leave other clients’ sessions open. |
| `upgradePending` or missing capability | Check `serverRevision` and `protocolVersion`. Once all projects are idle and sessions released, reconnect with the updated client or run `fliwright server start --json`. |
| `SERVER_DOWNGRADE` | Update the client requesting a restart. The running Server is newer. |
| `PROTOCOL_MISMATCH` | Update the clients to a compatible protocol. Use the matching client to stop an incompatible instance once idle. |
| `SERVER_CONFLICT` | Multiple legacy instances are live. Run `FLIWRIGHT_SERVER_DIR="$HOME/.fliwright/server/default-v4" fliwright server status --json` for the relevant historical directory. Coordinate session cleanup and use the updated client to reconnect after active work ends. |

## VM Service cannot be found

Check whether a shared session already points at the intended app. To attach
explicitly, use `fliwright session open --vm-url "$VM_URL" --json`. For
`session open`, the CLI also reads `FLIWRIGHT_VM_URL` or
`FLIWRIGHT_VM_SERVICE_URL`. With no target, the server looks for a unique
eligible project session before probing local ports 8181, 9189 and 54321.
A managed launch uses `--device-id`.

Use `fliwright doctor --vm-url "$VM_URL" --strict --json` to check the bridge
on the current endpoint. Copy the URL from this launch of `flutter run`.
A server process can outlive the shell that started it. Pass the target
explicitly when changing environments.

## Bridge handshake fails

Confirm that the app was launched through the test entrypoint and that it is a
debug/profile build:

```bash
flutter run -t test_driver/fliwright_app.dart
fliwright doctor
```

Do not add the bridge to a production release entrypoint. In release mode its
initializer intentionally returns without registering extensions.

## Tests run but artifacts are missing

Use a machine-readable reporter and inspect the reported path:

```bash
fliwright run --json --output .fliwright/run.json
fliwright artifacts show
```

The default run root is `~/.fliwright/<project-path>/runs/`. Set `runsRoot` in
`fliwright.config.ts` or pass the command-specific override when a CI worker
needs an isolated directory.

## Agent commands are unavailable

Fliwright uses Skills + CLI. Install the CLI in the target project, then inspect
`fliwright schema --json` and `fliwright doctor --strict --json`. Remove the old
MCP server configuration. If a session disconnects, inspect the operation journal
with `session status --session "$SESSION_ID" --operation-id "$OPERATION_ID" --json`
for a journaled operation. Inspect the corresponding task or saved evidence
when a journal entry is unavailable. Avoid replaying uncertain mutations.

## Package installation problems

The published packages require Node.js 22.12+ (22.x), 24.x, or 26+ and Vitest 5.0.5. In a
workspace, run `pnpm install --frozen-lockfile`; in a clean consumer, install
the CLI and Vitest packages together so peer dependencies resolve explicitly.
