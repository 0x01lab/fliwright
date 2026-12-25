---
command: "app.list"
group: app
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright app list

Inspect managed Flutter apps.

## When to use

Find a run ID or watch build progress across clients.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- With --watch, Ctrl+C stops observation and leaves the apps running. JSON progress goes to stderr.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `watch` | `--watch` | boolean | no | — | Stream build and run state changes until interrupted. |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### List runs

```sh
fliwright app list --json
```

### Watch build stages

```sh
fliwright app list --watch 'true' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| items | Active runs and recent terminal states, including a failure code when available. |

## Effects and failure handling

Registry effects: none. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "watch": {
      "type": "boolean"
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema app.list --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [app launch](./command-app.launch.md) — Start a Flutter app on a device.
- [app hot-restart](./command-app.hot-restart.md) — Hot restart a managed Flutter app.
- [app stop](./command-app.stop.md) — Stop one managed Flutter app.
- [Command index](./index.md)
