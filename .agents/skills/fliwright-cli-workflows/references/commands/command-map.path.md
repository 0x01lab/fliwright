---
command: "map.path"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map path

Find a shortest locally observed route.

## When to use

Check reachability for a build or scenario.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Requires matching observations across each action. No app inputs are sent.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | no | "blackbox" | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `from` | `--from` | string | yes | — | Starting surface ID. (minLength=1) |
| `to` | `--to` | string | yes | — | Destination surface ID. (minLength=1) |
| `buildId` | `--build-id` | string | no | — | Limit observations to this build. (minLength=1) |
| `scenarioId` | `--scenario-id` | string | no | — | Limit observations to this named scenario. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inspect the route to history

```sh
fliwright map path --from 'assets' --to 'history' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| steps | Ordered steps with attempt and evidence IDs. |
| reason | Why a route is unavailable. |

## Effects and failure handling

Registry effects: none. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "mode": {
      "type": "string",
      "enum": [
        "blackbox",
        "whitebox"
      ],
      "default": "blackbox"
    },
    "trustProject": {
      "type": "boolean"
    },
    "from": {
      "type": "string",
      "minLength": 1
    },
    "to": {
      "type": "string",
      "minLength": 1
    },
    "buildId": {
      "type": "string",
      "minLength": 1
    },
    "scenarioId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "from",
    "to"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.path --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map surfaces](./command-map.surfaces.md) — List surfaces by stable ID.
- [map rebuild](./command-map.rebuild.md) — Rebuild the local projection and optionally import a Trace.
- [Command index](./index.md)
