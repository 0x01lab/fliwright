---
command: "session.status"
group: session
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright session status

Read session state or one operation journal entry.

## When to use

Monitor live work and recover after a lost response.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- An explicit connection session is required (--session or FLIWRIGHT_SESSION).
- For a journaled operation use the envelope operationId. Task IDs and artifact run IDs serve different purposes.
- Status can be queried during long work. Missing journal data does not prove a mutation never ran. Inspect task, app and artifact evidence before retrying.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `operationId` | `--operation-id` | string | no | — | Session operation journal identity. Recover from a routed command envelope. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inspect current session

```sh
fliwright session status --session "$SESSION_ID" --json
```

### Recover an operation outcome

```sh
fliwright session status --operation-id 'OPERATION-ID' --session "$SESSION_ID" --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| session | Without operationId, inspect sessionId, generation, connected, state, leaseScope, activeTaskIds and operations. Use tdd status for the runtime snapshot. |
| operation | With operationId, inspect queued/running/succeeded/failed/cancelled state and available data/error. |

## Effects and failure handling

Registry effects: none. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "operationId": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema session.status --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [session cancel](./command-session.cancel.md) — Request cancellation of one active or queued session operation.
- [session reconnect](./command-session.reconnect.md) — Refresh the session’s app connection after queued work settles.
- [tdd status](./command-tdd.status.md) — Read TDD status from a live session or the saved local status file.
- [session close](./command-session.close.md) — Release a project session and its owned resources.
- [Command index](./index.md)
