---
command: "recording.finish"
group: execution
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright recording finish

Finish a shared recording and publish its Flow.

## When to use

Use the recording task ID after the previous controller has detached. Check completeness before consuming the artifact.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- The current controller must release the task before another client can claim it.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `taskId` | `--task-id` | string | yes | — | Task ID returned by explore start or explore replay. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Finish a detached recording

```sh
fliwright recording finish --task-id "$TASK_ID" --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| state | Terminal recording state. |
| artifactRef | Published Flow reference for complete recordings. |

## Effects and failure handling

Registry effects: `app`, `recording-artifacts`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "taskId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "taskId"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema recording.finish --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [record](./command-record.md) — Capture user interactions and produce recording, flow and automation draft evidence.
- [Command index](./index.md)
