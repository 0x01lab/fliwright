---
command: "explore.plan"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore plan

Build a page and entry inventory from trusted Dart sources.

## When to use

Review likely pages, route aliases, callback branches and configured scenarios before using a device.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Imports the trusted project configuration. Read the source at the returned sites and submit a review with the same revision using structured input. Each step names an entryId, scenario and name. Optional from and to fields refer to page IDs. Group aliases with pageIds, name and reason. A group can specify a unique surface such as scaffold:help.page for a keyed Scaffold or widget:HelpPage for an embedded page with no route name. Give each exclusion an entryId and reason.
- Select --agent for shareSource. This explicitly sends bounded source excerpts, page and scenario metadata to the configured AI adapter. A review does not authorize actions.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | yes | — | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `agent` | `--agent` | "codex" \| "claude" \| "custom-cli" | no | — | Explicit provider for --share-source. Choose codex, claude or custom-cli. |
| `agentModel` | `--agent-model` | string | no | — | Model name passed to the selected Codex or Claude CLI. (minLength=1) |
| `agentCommand` | `--agent-command` | string | no | — | Executable path for this task. Required for custom-cli. (minLength=1) |
| `agentArg` | `--agent-arg` | array<string> | no | — | Repeat for each custom-cli argument in order. Use --input for flag-like values. |
| `review` | `--review` | object | no | — | Structured source review with revision, groups, steps and excluded entries. Use --input for nested values. |
| `shareSource` | `--share-source` | boolean | no | — | Send bounded Dart source excerpts and candidate metadata to the configured AI adapter |
| `diagnostics` | `--diagnostics` | boolean | no | true | Collect dart analyze diagnostics for the project |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inventory a trusted project

```sh
fliwright explore plan --mode 'whitebox' --trust-project 'true' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| revision | Dart snapshot digest for review and build matching. |
| pages | Page IDs, locations, aliases and registration sites. |
| entries | Candidate and branch IDs, source sites, conditions and possible endpoints. |
| scenarios | Name, authentication requirement and mock availability. |
| diagnostics | Local dart analyze diagnostics. |
| status | awaiting-review or ready. |
| planId | Local immutable plan ID after review. |
| unassigned | Entries awaiting further analysis. |

## Effects and failure handling

Registry effects: `whitebox-source-analysis`, `trusted-project-import`, `optional-model`, `local-discovery-evidence`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "mode": {
      "type": "string",
      "enum": [
        "blackbox",
        "whitebox"
      ]
    },
    "trustProject": {
      "type": "boolean"
    },
    "agent": {
      "type": "string",
      "enum": [
        "codex",
        "claude",
        "custom-cli"
      ]
    },
    "agentModel": {
      "type": "string",
      "minLength": 1
    },
    "agentCommand": {
      "type": "string",
      "minLength": 1
    },
    "agentArg": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "review": {
      "type": "object",
      "properties": {
        "groups": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "pageIds": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 256
                },
                "minItems": 1
              },
              "reason": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "surface": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256,
                "pattern": "^(?:widget:[a-zA-Z_][\\w$]*(?:Page|Screen)|scaffold:.+)$"
              }
            },
            "required": [
              "name",
              "pageIds",
              "reason"
            ],
            "additionalProperties": false
          },
          "default": []
        },
        "steps": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "entryId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "scenario": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "from": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "to": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "state": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "priority": {
                "type": "integer",
                "minimum": 0,
                "maximum": 100,
                "default": 50
              }
            },
            "required": [
              "entryId",
              "scenario",
              "name"
            ],
            "additionalProperties": false
          }
        },
        "excluded": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "entryId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              "reason": {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              }
            },
            "required": [
              "entryId",
              "reason"
            ],
            "additionalProperties": false
          },
          "default": []
        },
        "revision": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        }
      },
      "required": [
        "steps",
        "revision"
      ],
      "additionalProperties": false
    },
    "shareSource": {
      "type": "boolean",
      "description": "Send bounded Dart source excerpts and candidate metadata to the configured AI adapter"
    },
    "diagnostics": {
      "type": "boolean",
      "description": "Collect dart analyze diagnostics for the project",
      "default": true
    }
  },
  "required": [
    "mode"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.plan --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [discover index](./command-discover.index.md) — Index project Dart callback bindings and branch candidates.
- [explore start](./command-explore.start.md) — Start local Robot, Hybrid or Agent exploration in a named scenario.
- [map plan](./command-map.plan.md) — Compare a reviewed source plan with actual Robot observations.
- [Command index](./index.md)
