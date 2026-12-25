---
command: "map.discard"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map discard

Discard selected pending proposals.

## When to use

Keep local evidence without accepting its proposal.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Existing project files stay untouched.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `change` | `--change` | array<string> | yes | — | Pending change IDs to discard locally. |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Discard a proposal

```sh
cat > 'fliwright-map.discard-input.json' <<'JSON'
{
  "change": [
    "change-id"
  ]
}
JSON
fliwright map discard --input 'fliwright-map.discard-input.json' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| selection | Discarded change IDs. |

## Effects and failure handling

Registry effects: `local-discovery-overlay`. These are coarse declarations; the behavior section explains actual reads/writes.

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
    }
  },
  "required": [
    "change"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.discard --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [map changes](./command-map.changes.md) — Inspect proposals in the local Discovery Overlay.
- [map rebuild](./command-map.rebuild.md) — Rebuild the local projection and optionally import a Trace.
- [Command index](./index.md)
