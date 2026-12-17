---
command: "explore.replay"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore replay

Replay a locally observed route to a surface.

## When to use

Check a known path from the named scenario baseline.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Grant each reviewed route action. Missing paths, incompatible states or unexpected destinations stop execution.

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
| `strategy` | `--strategy` | string | no | "robot" | Robot uses local rules. Hybrid and Agent can consult the configured AI adapter during exploration. |
| `allowAction` | `--allow-action` | array<string> | no | [] | Reviewed action IDs permitted in this test app, including replay. Repeat the flag or pass a JSON array. |
| `maxSteps` | `--max-steps` | integer | no | 32 | Maximum gesture count including replay attempts. (maximum=1000, exclusiveMinimum=0) |
| `maxMs` | `--max-ms` | integer | no | 60000 | Task wall-clock budget in milliseconds including lease waits and pauses. (maximum=3600000, exclusiveMinimum=0) |
| `maxNoNew` | `--max-no-new` | integer | no | 5 | Stop after this many exploration actions without new queue items. (exclusiveMinimum=0) |
| `maxScrolls` | `--max-scrolls` | integer | no | 3 | Maximum number of scroll gestures per task. (minimum=0) |
| `maxSamples` | `--max-samples` | integer | no | 3 | Maximum number of distinct list targets sampled per task. (minimum=0) |
| `surface` | `--surface` | string | yes | — | Stable surface ID from map surfaces. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Replay a recorded route

```sh
cat > 'fliwright-explore.replay-input.json' <<'JSON'
{
  "vmUrl": "$VM_URL",
  "scenario": "guest",
  "mode": "blackbox",
  "buildId": "debug",
  "surface": "$SURFACE_ID",
  "allowAction": [
    "$ACTION_ID"
  ]
}
JSON
fliwright explore replay --input 'fliwright-explore.replay-input.json' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| taskId | Task ID to poll. |
| sessionId | Connection worker ID. |

## Effects and failure handling

Registry effects: `whitebox-source-analysis`, `trusted-project-import`, `local-worker`, `app`, `local-discovery-evidence`, `local-discovery-overlay`. These are coarse declarations; the behavior section explains actual reads/writes.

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
      "const": "robot",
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
    "surface": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "scenario",
    "buildId",
    "mode",
    "surface"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.replay --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map path](./command-map.path.md) — Find a shortest locally observed route.
- [explore status](./command-explore.status.md) — Read a Robot task snapshot.
- [Command index](./index.md)
