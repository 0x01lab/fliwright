---
command: "explore.notebook.init"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook init

Create an empty agent map.

## When to use

Start exploring a named scenario without a source scan.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- The server returns a revision. Supply a saved plan only for a seeded map. Initialization refuses to overwrite map.json.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `directory` | `--directory` | string | yes | — | Local exploration directory (minLength=1) |
| `plan` | `--plan` | string | no | — | Optional saved plan for a source map. (minLength=1) |
| `scenario` | `--scenario` | string | yes | — | Authorized scenario name. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Create a guest notebook

```sh
fliwright explore notebook init --directory "$DIR" --scenario 'guest' --json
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
    "plan": {
      "type": "string",
      "minLength": 1
    },
    "scenario": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "directory",
    "scenario"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.init --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore notebook status](./command-explore.notebook.status.md) — Read progress and remaining pages.
- [explore notebook visit](./command-explore.notebook.visit.md) — Save an observed screen and its PNG.
- [Command index](./index.md)
