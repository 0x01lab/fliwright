---
command: "explore.check-agent"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore check-agent

Check a specified Agent with one synthetic task.

## When to use

Verify CLI invocation and action selection before sharing project data.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Choose --agent codex, claude or custom-cli. For custom-cli pass --agent-command and optional repeated --agent-arg. The check runs in a temporary directory and uses synthetic inputs.
- The text task has one eligible action. With --vision, compare two images to find the changed tile. A wrong choice or invalid reply fails the command.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `agent` | `--agent` | "codex" \| "claude" \| "custom-cli" | yes | — | Select the provider to invoke once for this check. |
| `agentModel` | `--agent-model` | string | no | — | Model name passed to the selected Codex or Claude CLI. (minLength=1) |
| `agentCommand` | `--agent-command` | string | no | — | Executable path for this task. Required for custom-cli. (minLength=1) |
| `agentArg` | `--agent-arg` | array<string> | no | — | Repeat for each custom-cli argument in order. Use --input for flag-like values. |
| `vision` | `--vision` | boolean | no | false | Compare two synthetic PNGs and select the changed tile. |
| `modelTimeoutMs` | `--model-timeout-ms` | integer | no | 30000 | Maximum time in milliseconds for the test invocation. (maximum=120000, exclusiveMinimum=0) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Check structured replies

```sh
fliwright explore check-agent --agent 'codex' --json
```

### Check visual comparison

```sh
fliwright explore check-agent --agent 'claude' --vision 'true' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| agent | Requested provider. |
| requestedModel | Requested model when specified. |
| vision | Whether visual comparison was requested. |
| images | Number of synthetic PNGs sent. |
| selected | Action ref returned by the Agent. |
| expected | Correct action ref. |
| elapsedMs | Duration in milliseconds. |

## Effects and failure handling

Registry effects: `optional-model`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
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
    "vision": {
      "type": "boolean",
      "default": false
    },
    "modelTimeoutMs": {
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 120000,
      "default": 30000
    }
  },
  "required": [
    "agent"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.check-agent --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore review](./command-explore.review.md) — Ask the configured Agent to review one batch and save a new source plan.
- [explore start](./command-explore.start.md) — Start local Robot, Hybrid or Agent exploration in a named scenario.
- [Command index](./index.md)
