---
command: "app.launch"
group: app
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright app launch

Start a Flutter app on a device.

## When to use

Launch a trusted configuration from .vscode/launch.json for Studio or CLI use.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- The command returns before the build completes. Watch app list for progress. Use session open with the device ID to attach automation to a running debug app.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `deviceId` | `--device-id` | string | yes | — | Online Flutter device ID. (minLength=1) |
| `configuration` | `--configuration` | string | yes | — | Unique Dart launch name or revision from app configurations. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Launch the Dev configuration

```sh
fliwright app launch --device-id 'emulator-5554' --configuration 'Dev' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| runId | Server run identity. |
| state | Starting, running, stopping, stopped or failed. |
| stage | Current Flutter phase. |

## Effects and failure handling

Registry effects: `app-launch`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1
    },
    "configuration": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "deviceId",
    "configuration"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema app.launch --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [app configurations](./command-app.configurations.md) — List Dart launch configurations.
- [app list](./command-app.list.md) — Inspect managed Flutter apps.
- [app stop](./command-app.stop.md) — Stop one managed Flutter app.
- [session open](./command-session.open.md) — Reuse a project session or connect a Flutter app.
- [Command index](./index.md)
