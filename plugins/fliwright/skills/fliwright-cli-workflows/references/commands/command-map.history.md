---
command: "map.history"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map history

Trace a surface through local Git commits.

## When to use

Review definitions and associated changes by surface ID.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Reads local commits without checkout or fetch.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `surface` | `--surface` | string | yes | — | Stable surface ID. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Review the assets surface

```sh
fliwright map history --surface 'assets' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| history | Commit IDs with semantic changes. |
| shallow | Whether local history may be incomplete. |

## Effects and failure handling

Registry effects: none. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "surface": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "surface"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.history --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map diff](./command-map.diff.md) — Compare Git map definitions by stable ID.
- [map surfaces](./command-map.surfaces.md) — List surfaces by stable ID.
- [Command index](./index.md)
