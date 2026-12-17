---
command: "map.rebuild"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map rebuild

Rebuild the local projection and optionally import a Trace.

## When to use

Reconcile project files, local evidence and review decisions.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- A Trace JSON bundle contains schemaVersion 1, catalog with targets and actions, an observations array and one trace with attempts from the same run and access mode. Project files stay untouched.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | no | "blackbox" | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `trace` | `--trace` | string | no | — | Local version 1 Trace bundle JSON file, relative to cwd. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Rebuild from saved evidence

```sh
fliwright map rebuild --json
```

### Import a Trace

```sh
fliwright map rebuild --trace 'artifacts/trace.json' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| pendingCount | Remaining proposals. |
| transitions | Projected transition count. |

## Effects and failure handling

Registry effects: `local-discovery-overlay`, `local-discovery-evidence`. These are coarse declarations; the behavior section explains actual reads/writes.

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
    "trace": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.rebuild --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map summary](./command-map.summary.md) — Count projected definitions and local evidence.
- [map changes](./command-map.changes.md) — Inspect proposals in the local Discovery Overlay.
- [Command index](./index.md)
