---
command: "map.diff"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map diff

Compare Git map definitions by stable ID.

## When to use

Inspect working files, a branch or two revisions.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- The default compares HEAD with the worktree. Branch comparison uses the merge base. Direct comparison resolves both revisions locally.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `from` | `--from` | string | no | — | Direct comparison start revision. (minLength=1) |
| `to` | `--to` | string | no | — | Direct comparison end revision. (minLength=1) |
| `base` | `--base` | string | no | — | Target branch for merge-base comparison. (minLength=1) |
| `head` | `--head` | string | no | — | Branch tip to compare, default HEAD. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Compare working definitions

```sh
fliwright map diff --json
```

### Compare a branch

```sh
fliwright map diff --base 'main' --head 'HEAD' --json
```

### Compare tags

```sh
fliwright map diff --from 'v1' --to 'v2' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| files | File status and rename facts. |
| changes | Semantic differences. |
| from / to | Actual comparison endpoints. |

## Effects and failure handling

Registry effects: none. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "from": {
      "type": "string",
      "minLength": 1
    },
    "to": {
      "type": "string",
      "minLength": 1
    },
    "base": {
      "type": "string",
      "minLength": 1
    },
    "head": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.diff --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map history](./command-map.history.md) — Trace a surface through local Git commits.
- [map status](./command-map.status.md) — Inspect the current map and local evidence.
- [Command index](./index.md)
