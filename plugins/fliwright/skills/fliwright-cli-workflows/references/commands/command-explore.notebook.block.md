---
command: "explore.notebook.block"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook block

Mark unvisited static routes as blocked.

## When to use

Record a verified prerequisite preventing a visit.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use the local notebook directory for one revision and scenario. Check status before continuing a previous session.
- A later visit removes the block. Unknown and previously visited routes are rejected.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `directory` | `--directory` | string | yes | — | Local exploration directory (minLength=1) |
| `revision` | `--revision` | string | yes | — | Revision returned by notebook init. (minLength=1) |
| `scenario` | `--scenario` | string | yes | — | Scenario stored in the notebook. (minLength=1) |
| `locations` | `--locations` | array<string> | yes | — | Unvisited static locations to mark. |
| `reason` | `--reason` | string | yes | — | Observed blocker. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Record a missing prerequisite

```sh
cat > 'fliwright-explore.notebook.block-input.json' <<'JSON'
{
  "directory": "$DIR",
  "revision": "$REVISION",
  "scenario": "guest",
  "locations": [
    "/profile"
  ],
  "reason": "Sign-in required"
}
JSON
fliwright explore notebook block --input 'fliwright-explore.notebook.block-input.json' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| count | Visit count. |
| last | Latest visit ID if present. |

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
    "locations": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "minItems": 1
    },
    "reason": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "directory",
    "revision",
    "scenario",
    "locations",
    "reason"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.block --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore notebook status](./command-explore.notebook.status.md) — Read progress and remaining pages.
- [Command index](./index.md)
