---
command: "explore.status"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore status

Read a Robot task snapshot.

## When to use

Inspect progress and remaining work during or after a task.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Completed tasks retain a local snapshot. A lost worker never triggers an automatic rerun.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `taskId` | `--task-id` | string | yes | — | Task ID returned by explore start or explore replay. (pattern=^[a-f0-9]{64}$) |
| `mode` | `--mode` | "blackbox" \| "whitebox" | no | "blackbox" | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inspect a task

```sh
fliwright explore status --task-id 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| state | Task state, including lost when the worker vanished. |
| reason | Stop or blocking reason. |
| attempts | Action attempts with local Trace evidence IDs. |
| blocked / pending / unattempted | Unavailable actions, actions awaiting approval and remaining work. |
| unresolved | Surfaces not reached. |

## Effects and failure handling

Registry effects: none. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "taskId": {
      "type": "string",
      "pattern": "^[a-f0-9]{64}$"
    },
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
    }
  },
  "required": [
    "taskId"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.status --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore start](./command-explore.start.md) — Start local Robot, Hybrid or Agent exploration in a named scenario.
- [explore pause](./command-explore.pause.md) — Pause a Robot task.
- [map summary](./command-map.summary.md) — Count projected definitions and local evidence.
- [Command index](./index.md)
