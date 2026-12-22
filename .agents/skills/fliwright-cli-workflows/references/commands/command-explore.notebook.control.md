---
command: "explore.notebook.control"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook control

Change exploration state.

## When to use

Pause, resume, stop or complete the selected exploration.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use the local notebook directory for one revision and scenario. Check status before continuing a previous session.
- Stop and complete are terminal. Already dispatched app actions can finish.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `directory` | `--directory` | string | yes | — | Local exploration directory (minLength=1) |
| `revision` | `--revision` | string | yes | — | Revision returned by notebook init. (minLength=1) |
| `scenario` | `--scenario` | string | yes | — | Scenario stored in the notebook. (minLength=1) |
| `action` | `--action` | "pause" \| "resume" \| "stop" \| "complete" | yes | — | Requested exploration lifecycle change. |
| `branchSequence` | `--branch-sequence` | integer | no | — | Last observed event sequence for automatic branch pauses (minimum=0) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Pause exploration

```sh
fliwright explore notebook control --directory "$DIR" --revision "$REVISION" --scenario 'guest' --action 'pause' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| state | Committed exploration state. |

## Effects and failure handling

Registry effects: `local-discovery-evidence`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "directory": {
      "type": "string",
      "minLength": 1,
      "description": "Local exploration directory"
    },
    "revision": {
      "type": "string",
      "minLength": 1
    },
    "scenario": {
      "type": "string",
      "minLength": 1
    },
    "action": {
      "type": "string",
      "enum": [
        "pause",
        "resume",
        "stop",
        "complete"
      ]
    },
    "branchSequence": {
      "type": "integer",
      "minimum": 0,
      "description": "Last observed event sequence for automatic branch pauses"
    }
  },
  "required": [
    "directory",
    "revision",
    "scenario",
    "action"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.control --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore notebook status](./command-explore.notebook.status.md) — Read progress and remaining pages.
- [Command index](./index.md)
