---
command: "map.impact"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map impact

Trace changed Dart declarations into the reviewed map.

## When to use

Plan a targeted review of changes since the merge base with a local branch.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Requires whitebox mode and project trust. Reads committed lib Dart snapshots including workspace members at each revision and the HEAD map. Review suggestions preserve all required tests.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | yes | — | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `base` | `--base` | string | yes | — | Local Git revision to compare with HEAD via their merge base. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Review a feature branch

```sh
fliwright map impact --mode 'whitebox' --trust-project 'true' --base 'main' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| from | Resolved merge base. |
| to | Resolved HEAD. |
| surfaces | Direct and indirect page dependencies. |
| paths | Affected map transitions. |
| tests | Tests linked through annotations. |
| unknown | Unresolved references and files. |
| review | Suggested review scope. |

## Effects and failure handling

Registry effects: `whitebox-source-analysis`. These are coarse declarations; the behavior section explains actual reads/writes.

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
      ]
    },
    "trustProject": {
      "type": "boolean"
    },
    "base": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "mode",
    "base"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.impact --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [discover index](./command-discover.index.md) — Index project Dart callback bindings and branch candidates.
- [map diff](./command-map.diff.md) — Compare Git map definitions by stable ID.
- [Command index](./index.md)
