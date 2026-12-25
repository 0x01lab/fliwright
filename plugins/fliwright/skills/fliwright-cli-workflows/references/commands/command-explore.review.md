---
command: "explore.review"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore review

Ask the configured Agent to review one batch and save a new source plan.

## When to use

Continue from a saved plan and its Robot evidence, or start from the current Dart inventory.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Choose --agent codex or claude with optional --agent-model. For --agent custom-cli supply --agent-command and repeat --agent-arg for each argument. Selection applies only to this request and its visual Robot task. The adapter receives system and a JSON prompt on stdin and returns JSON on stdout.
- Pass shareResults to send source metadata, configured scenario names, diagnostics and observation references. Add shareSource for bounded code excerpts. Opt in with shareScreenshots to include up to four recorded PNGs with aligned controls. With run this also selects live Agent guidance.
- One invocation reviews one batch. An empty batch or no actionable change returns unchanged. Restart at offset zero after changing plans.
- Inspect candidates and use explore start with the returned planId. With prior approval, run can submit the merged plan immediately with a matching buildId, scenario and allowCandidate. Poll explore status and read map plan after completion.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | yes | — | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `planId` | `--plan-id` | string | no | — | Reviewed whitebox plan returned by explore plan. Use its revision as the matching build ID. (pattern=^[a-f0-9]{64}$) |
| `offset` | `--offset` | integer | no | 0 | Zero-based position in the outstanding entries of this snapshot. (minimum=0) |
| `limit` | `--limit` | integer | no | 32 | Maximum entries for this Agent call. (minimum=1, maximum=100) |
| `agent` | `--agent` | "codex" \| "claude" \| "custom-cli" | no | — | Explicit provider for review and live visual decisions when running. |
| `agentModel` | `--agent-model` | string | no | — | Model name passed to the selected Codex or Claude CLI. (minLength=1) |
| `agentCommand` | `--agent-command` | string | no | — | Executable path for this task. Required for custom-cli. (minLength=1) |
| `agentArg` | `--agent-arg` | array<string> | no | — | Repeat for each custom-cli argument in order. Use --input for flag-like values. |
| `shareResults` | `--share-results` | boolean | no | — | Explicitly share the handoff metadata and Robot observation references with the configured adapter. |
| `shareSource` | `--share-source` | boolean | no | — | Allow the configured AI adapter to review bounded Dart excerpts and candidate metadata. |
| `run` | `--run` | boolean | no | — | Submit the resulting plan for the selected scenario when a new candidate has caller approval. |
| `shareScreenshots` | `--share-screenshots` | boolean | no | — | Send frame-aligned PNGs and visible controls to the AI adapter. Off by default. |
| `modelBudget` | `--model-budget` | integer | no | — | Maximum model calls for this task. Defaults to four for Hybrid and Agent, zero for Robot. (minimum=0, maximum=100) |
| `modelTimeoutMs` | `--model-timeout-ms` | integer | no | — | Per-call timeout in milliseconds. Defaults to 30000 with screenshots and 3000 otherwise. (minimum=1, maximum=30000) |
| `scenario` | `--scenario` | string | no | — | Named composed TestScenario in fliwright.config; resolve it before execution. (minLength=1) |
| `buildId` | `--build-id` | string | no | — | Observed app build identifier for compatible replay evidence. (minLength=1) |
| `allowCandidate` | `--allow-candidate` | array<string> | no | — | Explicitly approved source candidate IDs from this plan and scenario. Only unique exact key associations qualify. |
| `requestKey` | `--request-key` | string | no | — | Idempotency key within this project and worktree context. (minLength=1) |
| `deviceId` | `--device-id` | string | no | — | Flutter device id for an owned launch; mutually exclusive with vmUrl. (minLength=1) |
| `vmUrl` | `--vm-url` | string | no | — | Dart VM Service websocket URL. Omit to use project/environment endpoint resolution where supported. (minLength=1) |
| `maxSteps` | `--max-steps` | integer | no | 32 | Maximum gesture count including replay attempts. (maximum=1000, exclusiveMinimum=0) |
| `maxMs` | `--max-ms` | integer | no | 60000 | Task wall-clock budget in milliseconds including lease waits and pauses. (maximum=3600000, exclusiveMinimum=0) |
| `maxNoNew` | `--max-no-new` | integer | no | 5 | Stop after this many exploration actions without new queue items. (exclusiveMinimum=0) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Review saved evidence

```sh
fliwright explore review --mode 'whitebox' --trust-project 'true' --plan-id 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' --agent 'codex' --share-results 'true' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| summary | Input snapshot and coverage before review. |
| analysis | Validated findings, incremental review and unresolved questions. |
| planId | New plan ID when ready. Use this for map plan and subsequent reviews. |
| candidates | New entry and candidate IDs by scenario. |
| robot | Submitted Robot task when an approved new candidate matches the requested scenario. |

## Effects and failure handling

Registry effects: `whitebox-source-analysis`, `trusted-project-import`, `local-worker`, `app`, `local-discovery-evidence`, `local-discovery-overlay`, `optional-model`. These are coarse declarations; the behavior section explains actual reads/writes.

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
    "planId": {
      "type": "string",
      "pattern": "^[a-f0-9]{64}$"
    },
    "offset": {
      "type": "integer",
      "minimum": 0,
      "default": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100,
      "default": 32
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
    "shareResults": {
      "type": "boolean"
    },
    "shareSource": {
      "type": "boolean"
    },
    "run": {
      "type": "boolean"
    },
    "shareScreenshots": {
      "type": "boolean"
    },
    "modelBudget": {
      "type": "integer",
      "minimum": 0,
      "maximum": 100
    },
    "modelTimeoutMs": {
      "type": "integer",
      "minimum": 1,
      "maximum": 30000
    },
    "scenario": {
      "type": "string",
      "minLength": 1
    },
    "buildId": {
      "type": "string",
      "minLength": 1
    },
    "allowCandidate": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      }
    },
    "requestKey": {
      "type": "string",
      "minLength": 1
    },
    "deviceId": {
      "type": "string",
      "minLength": 1
    },
    "vmUrl": {
      "type": "string",
      "minLength": 1
    },
    "maxSteps": {
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 1000,
      "default": 32
    },
    "maxMs": {
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 3600000,
      "default": 60000
    },
    "maxNoNew": {
      "type": "integer",
      "exclusiveMinimum": 0,
      "default": 5
    }
  },
  "required": [
    "mode"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.review --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore handoff](./command-explore.handoff.md) — Prepare a local source exploration prompt.
- [explore start](./command-explore.start.md) — Start local Robot, Hybrid or Agent exploration in a named scenario.
- [explore status](./command-explore.status.md) — Read a Robot task snapshot.
- [map plan](./command-map.plan.md) — Compare a reviewed source plan with actual Robot observations.
- [Command index](./index.md)
