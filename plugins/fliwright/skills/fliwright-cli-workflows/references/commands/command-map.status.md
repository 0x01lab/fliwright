---
command: "map.status"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map status

Inspect the current map and local evidence.

## When to use

Check project state before review.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Git comparisons exclude pending discoveries.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | no | "blackbox" | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `buildId` | `--build-id` | string | no | — | Observed app build identifier for compatible replay evidence. (minLength=1) |
| `scenarios` | `--scenarios` | array<string> | no | — | Scenario IDs whose observed results count toward coverage. |
| `surface` | `--surface` | string | no | — | Stable surface ID from map surfaces. (minLength=1) |
| `target` | `--target` | string | no | — | Stable target ID for the review scope. (minLength=1) |
| `basis` | `--basis` | string | no | — | Require an exact match to this coverage comparison key. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inspect the current map

```sh
fliwright map status --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| git | Working files and semantic changes relative to HEAD, or the reason Git is unavailable. |
| pendingCount | Local proposals in this worktree context. |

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
    "buildId": {
      "type": "string",
      "minLength": 1
    },
    "scenarios": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "minItems": 1
    },
    "surface": {
      "type": "string",
      "minLength": 1
    },
    "target": {
      "type": "string",
      "minLength": 1
    },
    "basis": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.status --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map changes](./command-map.changes.md) — Inspect proposals in the local Discovery Overlay.
- [map diff](./command-map.diff.md) — Compare Git map definitions by stable ID.
- [Command index](./index.md)
