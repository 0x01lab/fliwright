---
command: "explore.notebook.resource"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook resource

Link an external reference to notebook nodes.

## When to use

Associate code, tests or run evidence with a page or visit.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use the local notebook directory for one revision and scenario. Check status before continuing a previous session.
- Choose existing graph targets. Only references are stored. Test coverage declarations do not establish execution.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `directory` | `--directory` | string | yes | — | Local exploration directory (minLength=1) |
| `revision` | `--revision` | string | yes | — | Revision returned by notebook init. (minLength=1) |
| `scenario` | `--scenario` | string | yes | — | Scenario stored in the notebook. (minLength=1) |
| `id` | `--id` | string | yes | — | Local key, e.g. case1 (minLength=1) |
| `kind` | `--kind` | string | yes | — | User-defined resource type. (minLength=1) |
| `ref` | `--ref` | string | yes | — | Project-relative reference or stable identifier (minLength=1) |
| `title` | `--title` | string | no | — | Display name for the reference. (minLength=1) |
| `relation` | `--relation` | string | yes | — | Directed relation from this resource to every target (minLength=1) |
| `target` | `--target` | array<string> | yes | — | Repeat for each target node ID from graph, e.g. page:/home |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Attach a model

```sh
cat > 'fliwright-explore.notebook.resource-input.json' <<'JSON'
{
  "directory": "$DIR",
  "revision": "$REVISION",
  "scenario": "guest",
  "id": "profile",
  "kind": "model",
  "ref": "lib/profile.dart#Profile",
  "relation": "supplies",
  "target": [
    "page:/home"
  ]
}
JSON
fliwright explore notebook resource --input 'fliwright-explore.notebook.resource-input.json' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| id | Resource graph ID. |
| relations | Number of outgoing relationships. |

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
    "id": {
      "type": "string",
      "minLength": 1,
      "description": "Local key, e.g. case1"
    },
    "kind": {
      "type": "string",
      "minLength": 1,
      "description": "Resource kind, e.g. test, model, mock, api or run"
    },
    "ref": {
      "type": "string",
      "minLength": 1,
      "description": "Project-relative reference or stable identifier"
    },
    "title": {
      "type": "string",
      "minLength": 1
    },
    "relation": {
      "type": "string",
      "minLength": 1,
      "description": "Directed relation from this resource to every target"
    },
    "target": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "minItems": 1,
      "description": "Repeat for each target node ID from graph, e.g. page:/home"
    }
  },
  "required": [
    "directory",
    "revision",
    "scenario",
    "id",
    "kind",
    "ref",
    "relation",
    "target"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.resource --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore notebook graph](./command-explore.notebook.graph.md) — Inspect navigation and resource relationships.
- [Command index](./index.md)
