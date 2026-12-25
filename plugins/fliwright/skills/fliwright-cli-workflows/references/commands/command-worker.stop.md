---
command: "worker.stop"
group: worker
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright worker stop

Stop the managed worker.

## When to use

Unload the login agent before maintenance.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Wait for active work to finish first. Configuration and data are retained.

## Input

No command-specific input fields.

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Stop the service

```sh
fliwright worker stop --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| role | Managed service. |
| status | healthy for Cloud, connected for Worker, or stopped. |
| pid / url | Running process and Cloud URL when ready. |

## Effects and failure handling

Registry effects: `launch-agent`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema worker.stop --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [worker status](./command-worker.status.md) — Check the managed worker.
- [worker start](./command-worker.start.md) — Install and connect a background Worker.
- [Command index](./index.md)
