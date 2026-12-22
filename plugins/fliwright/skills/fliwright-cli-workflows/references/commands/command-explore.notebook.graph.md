---
command: "explore.notebook.graph"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook graph

Inspect navigation and resource relationships.

## When to use

Find adjacent pages, evidence or linked resources.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use the local notebook directory for one revision and scenario. Check status before continuing a previous session.
- Choose at most one focus. A resource query returns the resource graph only. An edge without evidence is a declaration.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `directory` | `--directory` | string | yes | — | Local exploration directory (minLength=1) |
| `location` | `--location` | string | no | — | Page location or view identifier to focus on. (minLength=1) |
| `latest` | `--latest` | boolean | no | — | Include the latest compatible screenshot for each location across batches. |
| `resource` | `--resource` | string | no | — | Focus on a graph ID such as resource:case1 or visit:v1 (minLength=1) |
| `depth` | `--depth` | integer | no | — | Resource hops in both directions from a page or resource, default 2 (minimum=0) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inspect a page

```sh
fliwright explore notebook graph --directory "$DIR" --location '/home' --json
```

### Trace resource neighbors

```sh
fliwright explore notebook graph --directory "$DIR" --resource 'resource:profile' --depth '2' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| nodes | Pages for a page query. |
| edges | Page relations and evidence. |
| resources | Resource nodes and directed links. |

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
    },
    "location": {
      "type": "string",
      "minLength": 1
    },
    "latest": {
      "type": "boolean",
      "description": "Project latest compatible previews across notebook batches"
    },
    "resource": {
      "type": "string",
      "minLength": 1,
      "description": "Focus on a graph ID such as resource:case1 or visit:v1"
    },
    "depth": {
      "type": "integer",
      "minimum": 0,
      "description": "Resource hops in both directions from a page or resource, default 2"
    }
  },
  "required": [
    "directory"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.graph --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore notebook link](./command-explore.notebook.link.md) — Declare a page relationship.
- [explore notebook resource](./command-explore.notebook.resource.md) — Link an external reference to notebook nodes.
- [Command index](./index.md)
