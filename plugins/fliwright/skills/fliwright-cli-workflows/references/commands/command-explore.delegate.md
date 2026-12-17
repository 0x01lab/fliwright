---
command: "explore.delegate"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore delegate

Give one Codex invocation the exploration goal, Skill and source map.

## When to use

Let Codex inspect evidence and choose successive paths within an approved scope.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use an open session and a reviewed plan. Share results explicitly. Source excerpts and aligned images require separate opt-ins.
- Choose either an explicit allowCandidate list including prerequisites or policy=safe-navigation. The policy requires a matching --dart-define=FLIWRIGHT_BUILD_ID=<revision>, local screenshots, a direct single-callback tap to a static internal route and one exact, available widget binding. Mixed effects, risky destinations, ambiguous controls and excluded entries stay blocked. Only selected paths are executed.
- With safe-navigation, inspect_map lists blockedReason for rejected entries. Use an empty path first. Match run.navigation.entries without a reason to the latest frame and request the selected entryId. Each requested entry costs one step, including blocked paths. An empty path costs one step.
- One Codex process uses temporary local MCP tools to inspect the map and request paths. The CLI enforces the scenario, build and total budget. Check runs and added for actual outcomes.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | yes | — | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `planId` | `--plan-id` | string | yes | — | Reviewed whitebox plan returned by explore plan. Use its revision as the matching build ID. (pattern=^[a-f0-9]{64}$) |
| `buildId` | `--build-id` | string | yes | — | Observed app build identifier for compatible replay evidence. (minLength=1) |
| `scenario` | `--scenario` | string | yes | — | Named composed TestScenario in fliwright.config; resolve it before execution. (minLength=1) |
| `allowCandidate` | `--allow-candidate` | array<string> | no | — | Explicitly approved source candidate IDs from this plan and scenario. Only unique exact key associations qualify. |
| `policy` | `--policy` | "safe-navigation" | no | — | Opt into read-only navigation for ordered paths. Choose exactly one of --policy safe-navigation and --allow-candidate. |
| `homeRoute` | `--home-route` | string | no | — | Reset to a previously observed route in this scenario before each path. Otherwise use the scenario as configured. (pattern=^\/) |
| `maxMs` | `--max-ms` | integer | no | 600000 | Total time for delegation including Robot tasks, in milliseconds. (maximum=3600000, exclusiveMinimum=0) |
| `agent` | `--agent` | "codex" | yes | — | Explicitly select the Codex CLI for this task. |
| `agentCommand` | `--agent-command` | string | no | — | Executable path for this task. Required for custom-cli. (minLength=1) |
| `agentModel` | `--agent-model` | string | no | — | Model name passed to the selected Codex or Claude CLI. (minLength=1) |
| `goal` | `--goal` | string | yes | — | Exploration objective and completion criteria for the Agent. (minLength=1, maxLength=4096) |
| `maxSteps` | `--max-steps` | integer | no | 32 | Total requested path entries across all calls. An empty path costs one step. (maximum=1000, exclusiveMinimum=0) |
| `shareResults` | `--share-results` | boolean | yes | — | Required consent to send plan metadata and Robot outcomes to Codex. |
| `shareSource` | `--share-source` | boolean | no | — | Allow the configured AI adapter to review bounded Dart excerpts and candidate metadata. |
| `shareScreenshots` | `--share-screenshots` | boolean | no | — | Send frame-aligned PNGs and visible controls to the AI adapter. Off by default. |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Discover a new page

```sh
fliwright explore delegate --mode 'whitebox' --trust-project 'true' --plan-id 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' --build-id "$REVISION" --scenario 'guest' --policy 'safe-navigation' --agent 'codex' --goal 'Find an unvisited page and verify it visually' --share-results 'true' --share-screenshots 'true' --session "$SESSION_ID" --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| before | Initial map coverage. |
| after | Final coverage from Robot evidence. |
| added | Newly visited pages and observation IDs. |
| planId | Continue from this plan. |
| runs | Ordered Robot tasks, selection reasons and attempts. |
| imagesSent | Frame evidence IDs supplied to Codex. |
| remaining | Unused path step budget. |
| report | Final text from Codex. |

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
    "buildId": {
      "type": "string",
      "minLength": 1
    },
    "scenario": {
      "type": "string",
      "minLength": 1
    },
    "allowCandidate": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "minItems": 1
    },
    "policy": {
      "type": "string",
      "enum": [
        "safe-navigation"
      ]
    },
    "homeRoute": {
      "type": "string",
      "pattern": "^\\/"
    },
    "maxMs": {
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 3600000,
      "default": 600000
    },
    "agent": {
      "type": "string",
      "enum": [
        "codex"
      ]
    },
    "agentCommand": {
      "type": "string",
      "minLength": 1
    },
    "agentModel": {
      "type": "string",
      "minLength": 1
    },
    "goal": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4096
    },
    "maxSteps": {
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 1000,
      "default": 32
    },
    "shareResults": {
      "type": "boolean"
    },
    "shareSource": {
      "type": "boolean"
    },
    "shareScreenshots": {
      "type": "boolean"
    }
  },
  "required": [
    "mode",
    "planId",
    "buildId",
    "scenario",
    "agent",
    "goal",
    "shareResults"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.delegate --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore plan](./command-explore.plan.md) — Build a page and entry inventory from trusted Dart sources.
- [map plan](./command-map.plan.md) — Compare a reviewed source plan with actual Robot observations.
- [explore path](./command-explore.path.md) — Verify one ordered sequence of source entry IDs.
- [session open](./command-session.open.md) — Create a reusable local worker connected to an attached or managed Flutter app.
- [Command index](./index.md)
