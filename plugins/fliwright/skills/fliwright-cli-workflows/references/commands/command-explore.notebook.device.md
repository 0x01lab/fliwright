---
command: "explore.notebook.device"
group: explore
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright explore notebook device

Pin a project capture device.

## When to use

Use the same device for new map batches.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- The first viewport capture records its logical size, output scale and available display settings. Keep the PNG and its .capture.json together.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `deviceId` | `--device-id` | string | yes | — | Flutter device id for an owned launch; mutually exclusive with vmUrl. (minLength=1) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Choose a map device

```sh
fliwright explore notebook device --device-id 'DEVICE_ID' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| deviceId | Selected local device. |
| version | Project capture profile version. |

## Effects and failure handling

Registry effects: `local-discovery-evidence`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "deviceId"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema explore.notebook.device --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [explore notebook list](./command-explore.notebook.list.md) — Find notebooks for the current project.
- [explore notebook init](./command-explore.notebook.init.md) — Create an empty agent map.
- [Command index](./index.md)
