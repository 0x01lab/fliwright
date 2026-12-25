---
command: "explore.notebook.focus"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook focus

Show the current target on the Studio map.

## When to use

Publish progress before navigating, without adding evidence.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use the local notebook directory for one revision and scenario. Check status before continuing a previous session.
- Omit location to clear. A visit, block or two minutes without renewal also clears the indicator.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `directory` | `--directory` | string | yes | — | Local exploration directory (minLength=1) |
| `revision` | `--revision` | string | yes | — | Revision returned by notebook init. (minLength=1) |
| `scenario` | `--scenario` | string | yes | — | Scenario stored in the notebook. (minLength=1) |
| `location` | `--location` | string | no | — | Current route or view identifier. Omit to stop showing activity. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Explore home

```sh
fliwright explore notebook focus --directory "$DIR" --revision "$REVISION" --scenario 'guest' --location '/home' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| count | Visit count. |
| last | Last visit ID if present. |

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
    "location": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "directory",
    "revision",
    "scenario"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.focus --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore notebook status](./command-explore.notebook.status.md) — Read progress and remaining pages.
- [explore notebook visit](./command-explore.notebook.visit.md) — Save an observed screen and its PNG.
- [Command index](./index.md)
