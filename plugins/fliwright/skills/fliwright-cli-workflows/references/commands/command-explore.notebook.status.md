---
command: "explore.notebook.status"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook status

Read progress and remaining pages.

## When to use

Resume exploration and verify the notebook scope.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use the local notebook directory for one revision and scenario. Check status before continuing a previous session.
- Compare the last observation with the current app before continuing.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `directory` | `--directory` | string | yes | — | Local exploration directory (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Read progress

```sh
fliwright explore notebook status --directory "$DIR" --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| revision | Source revision. |
| scenario | Named scenario. |
| candidates | Static page count. |
| reached | Visited static page count. |
| visits | Total observations. |
| pending | Unvisited, unblocked routes. |
| blocked | Skipped routes with reasons. |
| discovered | Observed extra locations. |
| followUp | Visit IDs and issues. |
| last | Most recent visit when available. |

## Effects and failure handling

Registry effects: none. These are coarse declarations; the behavior section explains actual reads/writes.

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
    }
  },
  "required": [
    "directory"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.status --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore notebook visit](./command-explore.notebook.visit.md) — Save an observed screen and its PNG.
- [explore notebook block](./command-explore.notebook.block.md) — Mark unvisited static routes as blocked.
- [Command index](./index.md)
