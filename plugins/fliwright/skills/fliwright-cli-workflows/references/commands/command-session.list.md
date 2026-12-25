---
command: "session.list"
group: session
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright session list

List sessions for the current project.

## When to use

Identify an existing target before opening a connection or changing state.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Starts the local server on demand. Use server status for a passive server probe.
- Choose a connected session with endpoint or device scope. Skip lost entries and workers with leaseScope none. Check for active work before interacting.

## Input

No command-specific input fields.

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### List project sessions

```sh
fliwright session list --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| sessions[] | Check sessionId, connected, state, leaseScope, device and app identity when available, operations and activeTaskIds. |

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

Refresh the installed contract with `fliwright schema session.list --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [server status](./command-server.status.md) — Probe the shared local server.
- [session status](./command-session.status.md) — Read session state or one operation journal entry.
- [session open](./command-session.open.md) — Reuse a project session or connect a Flutter app.
- [Command index](./index.md)
