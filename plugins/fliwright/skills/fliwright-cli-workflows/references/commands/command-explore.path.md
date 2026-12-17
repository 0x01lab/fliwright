---
command: "explore.path"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore path

Verify one ordered sequence of source entry IDs.

## When to use

Use from an existing Codex or Claude conversation to continue exploring without launching another model.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use an open session. Pass entry IDs in order from the scenario baseline. An empty array captures the baseline.
- Choose either an explicit allowCandidate list including prerequisites or policy=safe-navigation. The policy requires a matching --dart-define=FLIWRIGHT_BUILD_ID=<revision>, local screenshots, a direct single-callback tap to a static internal route and one exact, available widget binding. Mixed effects, risky destinations, ambiguous controls and excluded entries stay blocked. Only selected paths are executed.
- Read the last frame and use the returned planId for the next path. Match navigation.evidenceId to this frame and choose an entryId without a reason. Replay prerequisites only when the scenario resets. A missing prerequisite, frame-unavailable or destination-diverged stops the path.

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
| `homeRoute` | `--home-route` | string | no | — | Reset to a previously observed route in this scenario. A mismatch stops the path before any clicks. (pattern=^\/) |
| `entryId` | `--entry-id` | array<string> | yes | — | Ordered source entry IDs including prerequisites. Use [] for a baseline capture. |
| `maxMs` | `--max-ms` | integer | no | 60000 | Task wall-clock budget in milliseconds including lease waits and pauses. (maximum=3600000, exclusiveMinimum=0) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inspect the current screen

```sh
cat > 'fliwright-explore.path-input.json' <<'JSON'
{
  "mode": "whitebox",
  "trustProject": true,
  "planId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "buildId": "$REVISION",
  "scenario": "guest",
  "policy": "safe-navigation",
  "entryId": []
}
JSON
fliwright explore path --input 'fliwright-explore.path-input.json' --session "$SESSION_ID" --json
```

### Verify a newly found entry

```sh
cat > 'fliwright-explore.path-input.json' <<'JSON'
{
  "mode": "whitebox",
  "trustProject": true,
  "planId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "buildId": "$REVISION",
  "scenario": "guest",
  "policy": "safe-navigation",
  "entryId": [
    "$ENTRY_ID"
  ]
}
JSON
fliwright explore path --input 'fliwright-explore.path-input.json' --session "$SESSION_ID" --json
```

### Restrict execution to an approved candidate

```sh
cat > 'fliwright-explore.path-input.json' <<'JSON'
{
  "mode": "whitebox",
  "trustProject": true,
  "planId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "buildId": "$REVISION",
  "scenario": "guest",
  "allowCandidate": [
    "$CANDIDATE_ID"
  ],
  "entryId": [
    "$ENTRY_ID"
  ]
}
JSON
fliwright explore path --input 'fliwright-explore.path-input.json' --session "$SESSION_ID" --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| planId | Plan including newly scheduled entries and inherited evidence. |
| taskId | Robot run identifier when submitted. |
| frames | Observed surfaces with local screenshot paths when available. |
| navigation | Under safe-navigation, the latest evidenceId and associated entries with actionId, candidateId, entryId, destination and any blocking reason. |
| blockedEntryId | Entry that stopped the path. Static rejection returns state=blocked before scheduling or device interaction. |
| reason | Completion or first blocker. |
| attempts | Actual action outcomes. |
| visited | Observed source pages. |
| reached | Verified planned steps. |

## Effects and failure handling

Registry effects: `whitebox-source-analysis`, `trusted-project-import`, `local-worker`, `app`, `local-discovery-evidence`, `local-discovery-overlay`. These are coarse declarations; the behavior section explains actual reads/writes.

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
    "entryId": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "maxItems": 1000
    },
    "maxMs": {
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 3600000,
      "default": 60000
    }
  },
  "required": [
    "mode",
    "planId",
    "buildId",
    "scenario",
    "entryId"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.path --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map plan](./command-map.plan.md) — Compare a reviewed source plan with actual Robot observations.
- [explore status](./command-explore.status.md) — Read a Robot task snapshot.
- [explore delegate](./command-explore.delegate.md) — Give one Codex invocation the exploration goal, Skill and source map.
- [Command index](./index.md)
