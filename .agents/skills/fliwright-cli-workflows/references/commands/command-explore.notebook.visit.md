---
command: "explore.notebook.visit"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook visit

Save an observed screen and its PNG.

## When to use

Record actual observations after inspecting the app.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use the local notebook directory for one revision and scenario. Check status before continuing a previous session.
- Use start for the first observation of each session. Otherwise set from to the previous visit ID. A reset records recovery without adding a navigation edge. The notebook copies the PNG locally. This command never drives the app.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `directory` | `--directory` | string | yes | — | Local exploration directory (minLength=1) |
| `revision` | `--revision` | string | yes | — | Revision returned by notebook init. (minLength=1) |
| `scenario` | `--scenario` | string | yes | — | Scenario stored in the notebook. (minLength=1) |
| `id` | `--id` | string | yes | — | Unique visit ID. (minLength=1) |
| `start` | `--start` | boolean | no | — | Start a new observed path without from or transition. |
| `from` | `--from` | string | no | — | Immediately previous visit ID. (minLength=1) |
| `location` | `--location` | string | yes | — | Route template or stable view identifier. (minLength=1) |
| `title` | `--title` | string | yes | — | Short state label. (minLength=1) |
| `action` | `--action` | string | yes | — | Observed action or starting state. (minLength=1) |
| `image` | `--image` | string | yes | — | Path to a local PNG. (minLength=1) |
| `issue` | `--issue` | string | no | — | Problem or remaining check. (minLength=1) |
| `transition` | `--transition` | "navigate" \| "observe" \| "reset" | no | — | Defaults to navigate for location changes and observe for the same location. Omit at session start. |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Observe a new starting point

```sh
fliwright explore notebook visit --directory "$DIR" --revision "$REVISION" --scenario 'guest' --id 'v1' --start 'true' --location '/home' --title 'Home' --action 'Observe' --image 'home.png' --json
```

### Record the next visit

```sh
fliwright explore notebook visit --directory "$DIR" --revision "$REVISION" --scenario 'guest' --id 'v2' --from 'v1' --location 'view:menu' --title 'Menu' --action 'Tap avatar' --image 'menu.png' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| count | Visit count. |
| last | Saved visit ID. |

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
      "minLength": 1
    },
    "start": {
      "type": "boolean"
    },
    "from": {
      "type": "string",
      "minLength": 1
    },
    "location": {
      "type": "string",
      "minLength": 1
    },
    "title": {
      "type": "string",
      "minLength": 1
    },
    "action": {
      "type": "string",
      "minLength": 1
    },
    "image": {
      "type": "string",
      "minLength": 1
    },
    "issue": {
      "type": "string",
      "minLength": 1
    },
    "transition": {
      "type": "string",
      "enum": [
        "navigate",
        "observe",
        "reset"
      ],
      "description": "Defaults to navigate for location changes and observe for the same location. Omit at session start."
    }
  },
  "required": [
    "directory",
    "revision",
    "scenario",
    "id",
    "location",
    "title",
    "action",
    "image"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.visit --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [app screenshot](./command-app.screenshot.md) — Save a viewport screenshot or a stitched vertical long PNG.
- [explore notebook path](./command-explore.notebook.path.md) — Read recorded steps up to a visit.
- [explore notebook graph](./command-explore.notebook.graph.md) — Inspect navigation and resource relationships.
- [Command index](./index.md)
