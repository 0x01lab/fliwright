---
command: "explore.handoff"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore handoff

Prepare a local source exploration prompt.

## When to use

Compare candidates with observed pages before asking an Agent to review the next routes.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use a trusted project. Supply planId for a saved plan and its Robot observations. Omit it to index the current project with dart analyze before the first review. The command runs locally without a device or model.
- Follow nextOffset until null for a fixed report. Compare snapshotId before combining batches. Review proposals before submitting a complete review to explore plan.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | yes | — | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `planId` | `--plan-id` | string | no | — | Reviewed whitebox plan returned by explore plan. Use its revision as the matching build ID. (pattern=^[a-f0-9]{64}$) |
| `offset` | `--offset` | integer | no | 0 | Zero-based position in the outstanding entry list for this snapshot. (minimum=0) |
| `limit` | `--limit` | integer | no | 32 | Maximum unassigned entries to include in this prompt. (minimum=1, maximum=100) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Prepare the first review

```sh
fliwright explore handoff --mode 'whitebox' --trust-project 'true' --json
```

### Review a saved plan

```sh
fliwright explore handoff --mode 'whitebox' --trust-project 'true' --plan-id 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' --limit '16' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| summary | Source revision, diagnostics, page and step coverage, unmatched surfaces, review backlog and nextOffset. |
| prompt | Agent instructions and JSON evidence for this batch. Contains project metadata. Keep local until sharing is authorized. |

## Effects and failure handling

Registry effects: `whitebox-source-analysis`, `trusted-project-import`. These are coarse declarations; the behavior section explains actual reads/writes.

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
    }
  },
  "required": [
    "mode"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.handoff --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore plan](./command-explore.plan.md) — Build a page and entry inventory from trusted Dart sources.
- [map plan](./command-map.plan.md) — Compare a reviewed source plan with actual Robot observations.
- [Command index](./index.md)
