---
command: "map.evidence"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map evidence

Read local evidence by ID.

## When to use

Inspect a coverage item or scheduled attempt.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use the same mode and worktree as the original task.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | no | "blackbox" | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `evidenceId` | `--evidence-id` | string | yes | — | Local observation or Trace ID from coverage or a task snapshot. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Read an attempt

```sh
fliwright map evidence --evidence-id "$EVIDENCE_ID" --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| evidenceId | Content identifier in the selected mode and worktree. |
| data | Saved observation or validated Trace bundle. |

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
    "evidenceId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "evidenceId"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.evidence --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map coverage](./command-map.coverage.md) — Inspect versioned local coverage.
- [explore status](./command-explore.status.md) — Read a Robot task snapshot.
- [Command index](./index.md)
