---
command: "server.status"
group: server
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright server status

Probe the shared local server.

## When to use

Check the instance used by CLI, VS Code and Studio without starting it.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- The probe does not create the server directory. A stopped server is a normal result before first use.
- Check session list for the current project. A ready server alone says nothing about Flutter connectivity.

## Input

No command-specific input fields.

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Check availability

```sh
fliwright server status --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| state | stopped when absent, otherwise ready or draining. |
| instanceId / serverVersion / pid | Identity and release of a running server. |
| protocolVersion / workerVersion / serverRevision | Wire protocol, worker protocol and running build revision when available. |
| upgradePending | This client has a newer compatible Server revision. |
| activeCount / retainedCount | Server-wide counts of active work and retained sessions when running. |

## Effects and failure handling

Registry effects: none. These are coarse declarations; the behavior section explains actual reads/writes.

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

Refresh the installed contract with `fliwright schema server.status --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [server start](./command-server.start.md) — Start or reuse the shared local server.
- [session list](./command-session.list.md) — List sessions for the current project.
- [server stop](./command-server.stop.md) — Stop an idle shared server.
- [Command index](./index.md)
