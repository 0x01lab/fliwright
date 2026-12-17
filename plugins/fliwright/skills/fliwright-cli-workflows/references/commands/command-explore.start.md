---
command: "explore.start"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore start

Start local Robot, Hybrid or Agent exploration in a named scenario.

## When to use

Inspect a test app or follow up on pending findings.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use a trusted test configuration. Setup runs the composed scenario, including its reset and authentication layers. Use a running bridge, an owned device launch or an existing session.
- Grant only reviewed test actions from app discover. A whitebox app task with planId uses the matching build and scenario, captures aligned screenshots and can also accept allowCandidate for exact matched keys. Other actions await permission. Only tap and scroll are supported.
- Use surface with surface scope, target with target scope, or branch with branch scope. Branch accepts an action ID or a whitebox association branch instanceId. Use mode whitebox with trustProject for the task and its controls. Optional surface selects a recorded starting point for target and branch. Impacted scope follows pending changes and neighboring paths. All inputs including replay count against maxSteps.
- Robot uses rules. Agent and Hybrid require --agent on every start. Hybrid requests advice on tied or blocked choices. Agent can request advice on each decision. The adapter receives action ordinals and kinds. With shareScreenshots, Agent and Hybrid can compare the previous and current PNGs with visible regions and action refs. Only images up to 3 MiB are attached. Return JSON with suggestions containing ref, kind and optional value. Allowed kinds are prioritize, name, group, form-value, visual-review and scenario. Unavailable or invalid advice falls back to rules.
- Reuse requestKey to look up the same task. Changed parameters conflict. Close the session when finished.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `vmUrl` | `--vm-url` | string | no | — | Dart VM Service websocket URL. Omit to use project/environment endpoint resolution where supported. (minLength=1) |
| `deviceId` | `--device-id` | string | no | — | Flutter device id for an owned launch; mutually exclusive with vmUrl. (minLength=1) |
| `requestKey` | `--request-key` | string | no | — | Idempotency key within this project and worktree context. (minLength=1) |
| `scenario` | `--scenario` | string | yes | — | Named composed TestScenario in fliwright.config; resolve it before execution. (minLength=1) |
| `buildId` | `--build-id` | string | yes | — | Observed app build identifier for compatible replay evidence. (minLength=1) |
| `mode` | `--mode` | "blackbox" \| "whitebox" | yes | — | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `strategy` | `--strategy` | "robot" \| "hybrid" \| "agent" | no | "robot" | Robot uses local rules. Hybrid and Agent can consult the configured AI adapter during exploration. |
| `allowAction` | `--allow-action` | array<string> | no | [] | Reviewed action IDs permitted in this test app, including replay. Repeat the flag or pass a JSON array. |
| `maxSteps` | `--max-steps` | integer | no | 32 | Maximum gesture count including replay attempts. (maximum=1000, exclusiveMinimum=0) |
| `maxMs` | `--max-ms` | integer | no | 60000 | Task wall-clock budget in milliseconds including lease waits and pauses. (maximum=3600000, exclusiveMinimum=0) |
| `maxNoNew` | `--max-no-new` | integer | no | 5 | Stop after this many exploration actions without new queue items. (exclusiveMinimum=0) |
| `maxScrolls` | `--max-scrolls` | integer | no | 3 | Maximum number of scroll gestures per task. (minimum=0) |
| `maxSamples` | `--max-samples` | integer | no | 3 | Maximum number of distinct list targets sampled per task. (minimum=0) |
| `agent` | `--agent` | "codex" \| "claude" \| "custom-cli" | no | — | Explicit provider required for agent and hybrid strategies. |
| `agentModel` | `--agent-model` | string | no | — | Model name passed to the selected Codex or Claude CLI. (minLength=1) |
| `agentCommand` | `--agent-command` | string | no | — | Executable path for this task. Required for custom-cli. (minLength=1) |
| `agentArg` | `--agent-arg` | array<string> | no | — | Repeat for each custom-cli argument in order. Use --input for flag-like values. |
| `planId` | `--plan-id` | string | no | — | Reviewed whitebox plan returned by explore plan. Use its revision as the matching build ID. (pattern=^[a-f0-9]{64}$) |
| `allowCandidate` | `--allow-candidate` | array<string> | no | — | Explicitly approved source candidate IDs from this plan and scenario. Only unique exact key associations qualify. |
| `modelBudget` | `--model-budget` | integer | no | — | Maximum model calls for this task. Defaults to four for Hybrid and Agent, zero for Robot. (minimum=0, maximum=100) |
| `modelTimeoutMs` | `--model-timeout-ms` | integer | no | — | Per-call timeout in milliseconds. Defaults to 30000 with screenshots and 3000 otherwise. (minimum=1, maximum=30000) |
| `shareResults` | `--share-results` | boolean | no | — | Allow the adapter to see the previous outcome category. Defaults to off. |
| `shareScreenshots` | `--share-screenshots` | boolean | no | — | Send frame-aligned PNGs and visible controls to the AI adapter. Off by default. |
| `scope` | `--scope` | "app" \| "surface" \| "target" \| "branch" \| "impacted" | no | "app" | Explore the app, a surface, a target, an action branch or the impacted neighborhood. |
| `surface` | `--surface` | string | no | — | Stable surface ID from map surfaces. (minLength=1) |
| `target` | `--target` | string | no | — | Stable target ID to inspect in target scope. (minLength=1) |
| `branch` | `--branch` | string | no | — | Action ID or whitebox branch instanceId to exercise in the selected scenario. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inspect the scenario without granting gestures

```sh
fliwright explore start --vm-url "$VM_URL" --scenario 'guest' --mode 'blackbox' --build-id 'debug' --json
```

### Explore with limited advice

```sh
fliwright explore start --vm-url "$VM_URL" --scenario 'guest' --mode 'blackbox' --build-id 'debug' --strategy 'hybrid' --model-budget '2' --json
```

### Exercise a reviewed action

```sh
cat > 'fliwright-explore.start-input.json' <<'JSON'
{
  "vmUrl": "$VM_URL",
  "scenario": "guest",
  "mode": "blackbox",
  "buildId": "debug",
  "allowAction": [
    "$ACTION_ID"
  ],
  "maxSteps": 3
}
JSON
fliwright explore start --input 'fliwright-explore.start-input.json' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| taskId | Persistent task ID for controls. |
| sessionId | Connection worker owning this task. |
| state | Initial state. Poll explore status for results. |

## Effects and failure handling

Registry effects: `whitebox-source-analysis`, `trusted-project-import`, `local-worker`, `app`, `local-discovery-evidence`, `local-discovery-overlay`, `optional-model`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "vmUrl": {
      "type": "string",
      "minLength": 1
    },
    "deviceId": {
      "type": "string",
      "minLength": 1
    },
    "requestKey": {
      "type": "string",
      "minLength": 1
    },
    "scenario": {
      "type": "string",
      "minLength": 1
    },
    "buildId": {
      "type": "string",
      "minLength": 1
    },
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
    "strategy": {
      "type": "string",
      "enum": [
        "robot",
        "hybrid",
        "agent"
      ],
      "default": "robot"
    },
    "allowAction": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "default": []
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
    },
    "maxScrolls": {
      "type": "integer",
      "minimum": 0,
      "default": 3
    },
    "maxSamples": {
      "type": "integer",
      "minimum": 0,
      "default": 3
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
    "planId": {
      "type": "string",
      "pattern": "^[a-f0-9]{64}$"
    },
    "allowCandidate": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      }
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
    "shareResults": {
      "type": "boolean"
    },
    "shareScreenshots": {
      "type": "boolean"
    },
    "scope": {
      "type": "string",
      "enum": [
        "app",
        "surface",
        "target",
        "branch",
        "impacted"
      ],
      "default": "app"
    },
    "surface": {
      "type": "string",
      "minLength": 1
    },
    "target": {
      "type": "string",
      "minLength": 1
    },
    "branch": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "scenario",
    "buildId",
    "mode"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.start --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [app discover](./command-app.discover.md) — Read Flutter interaction capabilities and record local Discovery Overlay proposals.
- [explore status](./command-explore.status.md) — Read a Robot task snapshot.
- [explore stop](./command-explore.stop.md) — Cancel a Robot task.
- [session close](./command-session.close.md) — Cancel active work, release owned runtime connections and shut down the worker.
- [Command index](./index.md)
