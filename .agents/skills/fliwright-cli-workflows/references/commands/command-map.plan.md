---
command: "map.plan"
group: map
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright map plan

Compare a reviewed source plan with actual Robot observations.

## When to use

Inspect page coverage, individual entry results and screenshots across named scenarios.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Use whitebox mode in the same trusted worktree. Compare map.visited against map.coverage.pages after grouping, and map.reached against map.steps.length. Coverage includes the original candidate count, targeted pages, scheduled entries, exclusions and outstanding review. Inspect page status for missing entries, unresolved keys, review decisions or pending execution.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `mode` | `--mode` | "blackbox" \| "whitebox" | yes | — | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |
| `planId` | `--plan-id` | string | yes | — | Reviewed whitebox plan returned by explore plan. Use its revision as the matching build ID. (pattern=^[a-f0-9]{64}$) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Inspect planned coverage

```sh
fliwright map plan --mode 'whitebox' --trust-project 'true' --plan-id 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| map | Grouped pages with incoming entry IDs, status and observations, planned steps with outcomes, coverage totals and contributing tasks. |
| review | Frozen decisions and scenario assignments. |
| unassigned | Entries outside the reviewed subset. |

## Effects and failure handling

Registry effects: none. These are coarse declarations; the behavior section explains actual reads/writes.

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
    }
  },
  "required": [
    "mode",
    "planId"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema map.plan --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore plan](./command-explore.plan.md) — Build a page and entry inventory from trusted Dart sources.
- [map evidence](./command-map.evidence.md) — Read local evidence by ID.
- [Command index](./index.md)
