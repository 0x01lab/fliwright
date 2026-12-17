---
command: "discover.index"
group: discover
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright discover index

Index project Dart callback bindings and branch candidates.

## When to use

Inspect static candidates offline before observing the running app.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Requires mode whitebox, trustProject, Dart 3.9+ and cached analyzer 10.1.0 dependencies. Run dart pub get in the installed @fliwright/core package to populate the cache.
- Record revision at build time. Supply that build ID when observing this build. Dynamic outcomes remain unknown.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | yes | — | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `buildId` | `--build-id` | string | no | — | Observed app build identifier for compatible replay evidence. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inspect static candidates

```sh
fliwright discover index --mode 'whitebox' --trust-project 'true' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| roots | Scanned lib directories in the project and declared Dart workspace members. |
| fileCount | Dart files in the snapshot. |
| revision | Digest of project-relative Dart source paths and contents. |
| version | Matched when the running build ID equals the digest and parsing is complete. |
| routes | Static GoRouter registrations with full paths, conditions, page or redirect kind and source sites. |
| unresolvedRoutes | Registration sites requiring manual review. |
| candidates | Declarations, callback bindings, conditions and unverified outcomes. |
| incomplete | Files with syntax diagnostics. |

## Effects and failure handling

Registry effects: `whitebox-source-analysis`. These are coarse declarations; the behavior section explains actual reads/writes.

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
    "buildId": {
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

Refresh the installed contract with `fliwright schema discover.index --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [app discover](./command-app.discover.md) — Read Flutter interaction capabilities and record local Discovery Overlay proposals.
- [map impact](./command-map.impact.md) — Trace changed Dart declarations into the reviewed map.
- [Command index](./index.md)
