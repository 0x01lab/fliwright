---
command: "app.hot-restart"
group: app
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright app hot-restart

Hot restart a managed Flutter app.

## When to use

Reset Dart state while keeping the Flutter process.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Check supportsRestart in app list before restarting.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `runId` | `--run-id` | string | yes | — | Managed Flutter run ID from app list. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Restart Dart

```sh
fliwright app hot-restart --run-id "$RUN_ID" --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| runId | Server run identity. |
| state | Starting, running, stopping, stopped or failed. |
| stage | Current Flutter phase. |

## Effects and failure handling

Registry effects: `app-control`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "runId"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema app.hot-restart --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [app list](./command-app.list.md) — Inspect managed Flutter apps.
- [app hot-reload](./command-app.hot-reload.md) — Reload Dart sources in a managed app.
- [Command index](./index.md)
