---
command: "map.apply"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map apply

Preview selected definitions or approve a saved preview.

## When to use

Review exact file contents before authorizing a project write.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Repeat change for each dependency. Approval writes only reviewed map files. Retry an interrupted approval with its original preview ID. Review conflicts exit 4.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `change` | `--change` | array<string> | no | — | Selected pending change IDs including dependencies. |
| `dryRun` | `--dry-run` | boolean | no | — | Save an exact review preview in local storage. |
| `preview` | `--preview` | string | no | — | Saved preview ID. (minLength=1) |
| `approve` | `--approve` | boolean | no | — | Authorize writing this preview to project files. |
| `confirmRetirement` | `--confirm-retirement` | boolean | no | — | Explicitly preview retirement of one entity. |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Preview selected changes

```sh
cat > 'fliwright-map.apply-input.json' <<'JSON'
{
  "change": [
    "change-id"
  ],
  "dryRun": true
}
JSON
fliwright map apply --input 'fliwright-map.apply-input.json' --json
```

### Approve a reviewed preview

```sh
fliwright map apply --preview "$PREVIEW_ID" --approve 'true' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| previewId | Identifier bound to this worktree, project contents, selection and Overlay. |
| files | Selected file diffs including initial manifest creation. |

## Effects and failure handling

Registry effects: `local-discovery-overlay`, `project-files`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "change": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "minItems": 1
    },
    "dryRun": {
      "type": "boolean"
    },
    "preview": {
      "type": "string",
      "minLength": 1
    },
    "approve": {
      "type": "boolean"
    },
    "confirmRetirement": {
      "type": "boolean"
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.apply --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map changes](./command-map.changes.md) — Inspect proposals in the local Discovery Overlay.
- [map status](./command-map.status.md) — Inspect the current map and local evidence.
- [Command index](./index.md)
