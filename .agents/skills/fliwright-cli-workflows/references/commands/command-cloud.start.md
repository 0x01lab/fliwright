---
command: "cloud.start"
group: cloud
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright cloud start

Install and start Cloud in the background.

## When to use

Start a local management console under the signed-in macOS account.

## Preconditions and behavior

- No live app required by the registry. Check command-specific runtime requirements below.
- No persistent session required. See usage for finite/session variants.
- Requires Apple Silicon and Node.js 26+. First start binds loopback. Existing settings are preserved in ~/.fliwright/services/cloud/server.json.
- The CLI installs its matching Cloud version on demand. Stop before upgrading.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `port` | `--port` | integer | no | — | Initial loopback port (default 4780) (minimum=1, maximum=65535) |
| `gitlab` | `--gitlab` | string | no | — | Initial GitLab repository hostname (maxLength=253, pattern=^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]*[a-z\d]$) |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Start Cloud

```sh
fliwright cloud start --json
```

### Initialize a GitLab repository host

```sh
fliwright cloud start --port '4780' --gitlab 'gitlab.example.org' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| role | Managed service. |
| status | healthy for Cloud, connected for Worker, or stopped. |
| pid / url | Running process and Cloud URL when ready. |

## Effects and failure handling

Registry effects: `npm-install`, `launch-agent`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "port": {
      "type": "integer",
      "minimum": 1,
      "maximum": 65535,
      "description": "Initial loopback port (default 4780)"
    },
    "gitlab": {
      "type": "string",
      "maxLength": 253,
      "pattern": "^(?:[a-z\\d](?:[a-z\\d-]{0,61}[a-z\\d])?\\.)+[a-z][a-z\\d-]*[a-z\\d]$",
      "description": "Initial GitLab repository hostname"
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema cloud.start --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [cloud status](./command-cloud.status.md) — Check the managed cloud.
- [cloud stop](./command-cloud.stop.md) — Stop the managed cloud.
- [worker start](./command-worker.start.md) — Install and connect a background Worker.
- [Command index](./index.md)
