---
command: "explore.notebook.link"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook link

Declare a page relationship.

## When to use

Record a known entry or prerequisite without claiming a visit.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use the local notebook directory for one revision and scenario. Check status before continuing a previous session.
- Use location names for both endpoints. For requires, the source depends on the destination.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `directory` | `--directory` | string | yes | — | Local exploration directory (minLength=1) |
| `revision` | `--revision` | string | yes | — | Revision returned by notebook init. (minLength=1) |
| `scenario` | `--scenario` | string | yes | — | Scenario stored in the notebook. (minLength=1) |
| `kind` | `--kind` | "navigation" \| "requires" | yes | — | Navigation or prerequisite relation. |
| `from` | `--from` | string | yes | — | Source location (minLength=1) |
| `to` | `--to` | string | yes | — | Destination or prerequisite location (minLength=1) |
| `action` | `--action` | string | yes | — | Navigation action or prerequisite description (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Declare a prerequisite

```sh
fliwright explore notebook link --directory "$DIR" --revision "$REVISION" --scenario 'guest' --kind 'requires' --from '/profile' --to '/login' --action 'Profile requires sign-in' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| links | Number of declared relationships. |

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
    "kind": {
      "type": "string",
      "enum": [
        "navigation",
        "requires"
      ]
    },
    "from": {
      "type": "string",
      "minLength": 1,
      "description": "Source location"
    },
    "to": {
      "type": "string",
      "minLength": 1,
      "description": "Destination or prerequisite location"
    },
    "action": {
      "type": "string",
      "minLength": 1,
      "description": "Navigation action or prerequisite description"
    }
  },
  "required": [
    "directory",
    "revision",
    "scenario",
    "kind",
    "from",
    "to",
    "action"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.link --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore notebook graph](./command-explore.notebook.graph.md) — Inspect navigation and resource relationships.
- [Command index](./index.md)
