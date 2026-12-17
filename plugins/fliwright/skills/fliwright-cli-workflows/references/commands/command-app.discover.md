---
command: "app.discover"
group: app
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright app discover

Read Flutter interaction capabilities and record local Discovery Overlay proposals.

## When to use

Use to inventory the current Flutter view before reviewing app map changes.

## Preconditions and behavior

- A running Flutter app with fliwright_bridge; attach with vmUrl/project configuration or use a connection session.
- No persistent session required. See usage for finite/session variants.
- Select blackbox or whitebox and attach by VM URL, environment endpoint or session. Whitebox requires trustProject and returns source candidates and associations. An unavailable or incompatible discovery bridge exits 3.
- Discovery observes the current frame. The command saves evidence and pending proposals in machine-local runtime storage.
- Set includeScreenshot to request a saved single-view PNG. The result includes a frame-bound reference when available.
- Provide buildId, scenarioId and stateId when recording the layout baseline and subsequent observations. Layout comparisons require matching labels and view environment. These labels describe the running app.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `vmUrl` | `--vm-url` | string | no | — | Dart VM Service websocket URL. Omit to use project/environment endpoint resolution where supported. (minLength=1) |
| `mode` | `--mode` | "blackbox" \| "whitebox" | yes | — | Explicit discovery access mode. Whitebox requires trustProject. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `includeScreenshot` | `--include-screenshot` | boolean | no | — | Save a PNG reference if the same single-view frame is still available. |
| `buildId` | `--build-id` | string | no | — | Identifier of the running app build for layout comparison. (minLength=1) |
| `scenarioId` | `--scenario-id` | string | no | — | Name of the active scenario for layout comparison. (minLength=1) |
| `stateId` | `--state-id` | string | no | — | Identifier of the current page state for layout comparison. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Discover current Flutter interactions

```sh
fliwright app discover --vm-url "$VM_URL" --mode 'blackbox' --json
```

### Associate Dart branches

```sh
fliwright app discover --vm-url "$VM_URL" --mode 'whitebox' --trust-project 'true' --build-id "$BUILD_DIGEST" --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| views | View geometry, action evidence and independent structure, layout and interaction fingerprints. |
| overlay | Path to local observation evidence, pending count and newly added proposal count. |

## Effects and failure handling

Registry effects: `whitebox-source-analysis`, `local-discovery-evidence`, `local-discovery-overlay`. These are coarse declarations; the behavior section explains actual reads/writes.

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
    "includeScreenshot": {
      "type": "boolean"
    },
    "buildId": {
      "type": "string",
      "minLength": 1
    },
    "scenarioId": {
      "type": "string",
      "minLength": 1
    },
    "stateId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "mode"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema app.discover --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [app observe](./command-app.observe.md) — List current UI candidates, optionally filtered by role.
- [app snapshot](./command-app.snapshot.md) — Capture the app’s readable widget snapshot and opaque interaction refs.
- [Command index](./index.md)
