---
command: "server.stop"
group: server
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright server stop

Stop an idle shared server.

## When to use

Use during maintenance after coordinating with other clients.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- SERVER_BUSY leaves the server running. Check for in-flight requests, active tasks and retained sessions across projects. Never close another client’s session to force a stop.
- Ordinary session cleanup leaves the server running. The next project command can start it again.

## Input

No command-specific input fields.

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Stop an idle server

```sh
fliwright server stop --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| state | stopped when already absent or after the endpoint closes. |
| instanceId | Previous instance when a server was stopped. |

## Effects and failure handling

Registry effects: `local-server`. These are coarse declarations; the behavior section explains actual reads/writes.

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

Refresh the installed contract with `fliwright schema server.stop --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [server status](./command-server.status.md) — Probe the shared local server.
- [session list](./command-session.list.md) — List sessions for the current project.
- [session close](./command-session.close.md) — Release a project session and its owned resources.
- [Command index](./index.md)
