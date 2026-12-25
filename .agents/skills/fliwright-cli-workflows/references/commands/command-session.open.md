---
command: "session.open"
group: session
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright session open

Reuse a project session or connect a Flutter app.

## When to use

Use for repeated exploration, recording and persistent TDD.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Check session list first. The server reuses a matching connected session before attempting a new connection. Launch options only apply to a new session.
- Choose --vm-url or --device-id. Without a pin, session open checks FLIWRIGHT_VM_URL or FLIWRIGHT_VM_SERVICE_URL, then a selected session, then a unique eligible session or VM discovery. For SESSION_AMBIGUOUS inspect the list and pass the intended ID to subsequent commands.
- A new managed launch starts TDD automatically. Check tdd status --session before starting TDD on an existing session.
- Keep the same --cwd and runtime root. Close only sessions you created and no other client needs.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `vmUrl` | `--vm-url` | string | no | — | Dart VM Service websocket URL. Omit to use project/environment endpoint resolution where supported. (minLength=1) |
| `deviceId` | `--device-id` | string | no | — | Flutter device id for an owned launch; mutually exclusive with vmUrl. (minLength=1) |
| `target` | `--target` | string | no | — | Flutter entrypoint for a managed launch, e.g. lib/main_fliwright.dart. (minLength=1) |
| `config` | `--config` | string | no | — | TDD configuration root; resolved relative to cwd. (minLength=1) |
| `projectId` | `--project-id` | string | no | — | Flutter project directory passed to managed launch; defaults to cwd. (minLength=1) |
| `flutterArgs` | `--flutter-args` | array<string> | no | — | Additional flutter launch arguments as an array; repeat the flag or supply a JSON array. |
| `scenario` | `--scenario` | string | no | — | Named composed TestScenario in fliwright.config; resolve it before execution. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Reuse a unique session or discover the app

```sh
fliwright session open --json
```

### Attach to a running app

```sh
fliwright session open --vm-url "$VM_URL" --json
```

### Select a device for managed launch

```sh
fliwright session open --device-id 'DEVICE_ID' --target 'lib/main_fliwright.dart' --scenario 'logged-in' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| sessionId | Pass this value as --session on later commands. |
| state / connected / leaseScope | Session state, connectivity and endpoint or device scope. |
| deviceId / deviceName / platform / appName | Target identity when known. |
| generation / operations / activeTaskIds | Worker generation and active work. |
| hasTdd | Present and true when a runtime exists. |

## Effects and failure handling

Registry effects: `local-worker`, `app-connection`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "vmUrl": {
      "type": "string",
      "minLength": 1
    },
    "deviceId": {
      "type": "string",
      "minLength": 1
    },
    "target": {
      "type": "string",
      "minLength": 1
    },
    "config": {
      "type": "string",
      "minLength": 1
    },
    "projectId": {
      "type": "string",
      "minLength": 1
    },
    "flutterArgs": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "scenario": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema session.open --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [session list](./command-session.list.md) — List sessions for the current project.
- [session status](./command-session.status.md) — Read session state or one operation journal entry.
- [tdd status](./command-tdd.status.md) — Read TDD status from a live session or the saved local status file.
- [session close](./command-session.close.md) — Release a project session and its owned resources.
- [Command index](./index.md)
