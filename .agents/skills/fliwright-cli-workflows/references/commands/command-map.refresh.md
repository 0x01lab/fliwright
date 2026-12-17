---
command: "map.refresh"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map refresh

Observe the current surface without navigating.

## When to use

Refresh local evidence before targeted exploration.

## Preconditions and behavior

- A running Flutter app with fliwright_bridge; attach with vmUrl/project configuration or use a connection session.
- No persistent session required. See usage for finite/session variants.
- No gestures or scenario setup. A missing surface stays unresolved.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `vmUrl` | `--vm-url` | string | no | — | Dart VM Service websocket URL. Omit to use project/environment endpoint resolution where supported. (minLength=1) |
| `surface` | `--surface` | string | no | — | Stable surface ID from map surfaces. (minLength=1) |
| `buildId` | `--build-id` | string | no | — | Observed app build identifier for compatible replay evidence. (minLength=1) |
| `scenarioId` | `--scenario-id` | string | no | — | Scenario label for the current read-only observation. (minLength=1) |
| `stateId` | `--state-id` | string | no | — | Stable state label for the current observation. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Refresh the current view

```sh
fliwright map refresh --vm-url "$VM_URL" --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| reached | Whether the requested stable surface was observed. |
| surfaces | Stable surface IDs in the current observation. |
| overlay | Local evidence and proposal counts. |

## Effects and failure handling

Registry effects: `local-discovery-evidence`, `local-discovery-overlay`. These are coarse declarations; the behavior section explains actual reads/writes.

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
    "surface": {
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
    },
    "stateId": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.refresh --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [app discover](./command-app.discover.md) — Read Flutter interaction capabilities and record local Discovery Overlay proposals.
- [map changes](./command-map.changes.md) — Inspect proposals in the local Discovery Overlay.
- [explore start](./command-explore.start.md) — Start local Robot, Hybrid or Agent exploration in a named scenario.
- [Command index](./index.md)
