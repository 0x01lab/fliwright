---
command: "run"
group: execution
status: implemented
source: packages/fliwright-cli/src/registry
---

# fliwright run

Run selected Vitest automation tests and save canonical run evidence.

## When to use

Use for finite verification and CI. Leave --vm-url and --device-id unset for automatic selection, or pin an app or device.

## Preconditions and behavior

- Use a bridge-enabled Flutter app. It may already be running, or the CLI or a test fixture can launch it.
- No persistent session required. See usage for finite/session variants.
- Declare test.platform('android') or test.scenario('guest').platform('ios') for OS-specific cases. Check data.suites[].cases[] in catalog for platform and disabled. Select at most one required OS per run with --test or --test-name. Portable cases can join either platform.
- For an approved path test, supply --build-id and launch Flutter with the same --dart-define=FLIWRIGHT_BUILD_ID=<id>. Replay checks the running app before and after every action. Regenerate older path tests to bind verification to exact trace attempts.
- For ordinary Flutter runs, prefer a verified matching app, then a free online simulator. Only a selected runnable case with an OS requirement can trigger startup of an existing shutdown simulator. For example, an Android requirement can boot an AVD when only iOS is online. The driver checks the VM operating system before the test body.
- Use devices list --platform android to inspect the inventory. An Android launch waits for the selected AVD to come online and finish booting. Supply --target and --flutter-args for a custom managed launch. Verify the app flavor when reusing an existing VM.
- Use --vm-url to pin an app or --device-id to pin a device, including a physical phone. Incompatible targets fail. Regular attach and managed launch accept only one pin.
- For fixtures that manage their own app, use --self-managed-app. It makes an initial VM Service optional and passes the resolved device ID to the test worker via FLIWRIGHT_RUN_DEVICE_ID. An explicit flag overrides the variable inherited from the calling shell. This mode accepts --vm-url alongside --device-id.
- The named --scenario is prepared before each attempt, including retries. Strict startup isolation needs a managed app with waiting bootstrap.
- With native automation enabled, the supervisor waits for the first selected attempt before launching the app; there is no bootstrap launch or initial VM URL requirement. Static skips cause no app launch. Every managed attempt stops and relaunches the app, including retries and tests without a device layer, then uses its new verified endpoint and VM process binding. Attach and ordinary Flutter managed runs still resolve an initial endpoint. Android emulator native runs require native.tools.apkAnalyzer; the first actual attempt builds/installs one Debug APK and later attempts launch the same verified installation without flutter run. This installed path rejects keepAppAlive. Physical Android and iOS keep the existing launcher. Unconfirmed connection/process cleanup fails the run and quarantines the device; ordinary managed keepAppAlive retains the final app.
- Device scenario requiredCapabilities are checked before managed launch and Bridge connection, and again on every retry. Native automation must be enabled. Device baseline, permission, media and camera-source mutations remain unimplemented and fail setup before platform work.
- Native preparation capability failures name only a known capability and its unsupported/unverified/not-ready/missing state. Later attempts remain fenced and retain the original sanitized preparation failure. Check live device.capabilities() and the first failure instead of replaying writes. iOS native.fill.basic and native.fill.unicode remain unverified; an input test file does not establish device support.
- --timeout is the test timeout in milliseconds; --deadline bounds the whole command, including launch and finalization.
- --output writes a JSON report; --junit-output writes XML independently. --json cannot be combined with a non-JSON --reporter.
- A finite attach run releases its own connection and leaves the app on its final screen. VS Code test actions have their own home-reset setting. For an explicit CLI home reset, use app interact navigate with navigationAction=resetToHome after the run.
- Managed apps stop by default. keepAppAlive requests detach after a completed run on supported managed launchers. Resolve the live endpoint again before follow-up interaction. An isolated run uses the endpoint selected by --session, or a unique eligible project session before automatic selection. Multiple matches require an explicit target.
- Exit 1 means failed tests; exit 3 means runner/environment/finalization failure. Upload artifacts on every CI outcome.

## Input

| JSON field | CLI syntax | Type / values | Required | Schema default | Meaning |
| --- | --- | --- | --- | --- | --- |
| `deviceId` | `--device-id` | string | no | — | Explicit test device. With selfManagedApp the fixture receives the ID and handles app launch. Otherwise the CLI starts Flutter on the device and vmUrl is mutually exclusive. (minLength=1) |
| `selfManagedApp` | `--self-managed-app` | boolean | no | — | Let the test fixtures manage the app lifecycle and start without an initial VM Service. |
| `target` | `--target` | string | no | — | Flutter entrypoint for a managed launch, e.g. lib/main_fliwright.dart. (minLength=1) |
| `flutterArgs` | `--flutter-args` | array<string> | no | — | Additional flutter launch arguments as an array; repeat the flag or supply a JSON array. |
| `keepAppAlive` | `--keep-app-alive` | boolean | no | — | Retain the managed app when this command releases its runtime. Does not grant ownership of an attached app. |
| `test` | `--test` | string | no | — | Vitest file pattern to select automation tests. (minLength=1) |
| `testName` | `--test-name` | string | no | — | Test-name selection or generated test name; see this command’s usage. (minLength=1) |
| `caseSelection` | `--case-selection` | object | no | — | Internal exact Vitest case selection resolved from a trusted catalog. Includes stable case id, checkout-relative file, full title path and duplicate ordinal; does not accept a name regular expression. |
| `vmUrl` | `--vm-url` | string | no | — | Dart VM Service websocket URL. Omit to use project/environment endpoint resolution where supported. (minLength=1) |
| `reporter` | `--reporter` | "pretty" \| "json" \| "junit" | no | — | Human/JSON/JUnit stdout rendering. With --json, only json is accepted. |
| `timeout` | `--timeout` | integer | no | — | Milliseconds for the test runner, target wait or extended action, depending on the command. (exclusiveMinimum=0) |
| `screenshot` | `--screenshot` | "file" \| "base64" \| "off" | no | — | Runner screenshot evidence policy: file, base64 or off. |
| `recordingMode` | `--recording-mode` | "standard" \| "full" \| "off" | no | — | Runner timeline/recording evidence level. |
| `output` | `--output` | string | no | — | Write the JSON run report here. Use junitOutput for XML. (minLength=1) |
| `junitOutput` | `--junit-output` | string | no | — | Path for a separate JUnit XML report, including failed runs. (minLength=1) |
| `runsRoot` | `--runs-root` | string | no | — | Canonical run directory. Overrides config/FLIWRIGHT_RUNS_ROOT; default ~/.fliwright/<project-path>/runs. Relative paths use the project root. (minLength=1) |
| `scenario` | `--scenario` | string | no | — | Named composed TestScenario in fliwright.config; resolve it before execution. (minLength=1) |
| `release` | `--release` | object | no | — | JSON object with confirmed app/version/build/commit/platform/environment for the tested build. Unknown fields may be omitted. Preserved in real run results and exports; never inferred from source or independently attested. |
| `testAppFinish` | `--test-app-finish` | "reset-home" \| "keep-alive" | no | — | Return a reusable app home after testing or keep its final screen. |
| `buildId` | `--build-id` | string | no | — | Observed app build identifier for compatible replay evidence. (minLength=1) |
| `mode` | `--mode` | "blackbox" \| "whitebox" | no | — | Command-specific execution/generation/synchronization mode; see conditions above. |
| `trustProject` | `--trust-project` | boolean | no | — | Explicitly trust this project for this whitebox request. Repeat with mode whitebox for task controls and map reads. |

Requiredness/defaults above come from the input schema. Conditional requirements and effective implementation defaults are explained above; “—” means no Zod default. Every command also accepts [common options](./common.md#common-options). JSON keys use camelCase; flags use kebab-case. Positional fields are supplied positionally or in --input, not as flags.

## Examples

Examples assume a project with Fliwright installed. Replace app-specific keys, scenario/flow names and uppercase placeholders. For live examples, set VM_URL to your actual websocket endpoint; set SESSION_ID from session open where used.

### Run against a shared session endpoint

```sh
fliwright run --test '.fliwright/tests/cart.test.ts' --session "$SESSION_ID" --json
```

### Automatically select a target for a case declared with test.platform('android')

```sh
fliwright run --test '.fliwright/tests/navigation.test.ts' --test-name 'Android back navigation' --target 'lib/main_fliwright.dart' --json
```

### Attach, run a named baseline, retain CI evidence

```sh
fliwright run --vm-url "$VM_URL" --test '.fliwright/tests/**/*.test.ts' --scenario 'logged-in' --junit-output 'artifacts/junit.xml' --runs-root 'artifacts/runs' --deadline '180000' --json
```

### Launch and stop a managed app

```sh
fliwright run --device-id 'DEVICE_ID' --target 'lib/main_fliwright.dart' --test '.fliwright/tests/counter.test.ts' --json
```

### Let a fixture own a cold-start run

```sh
fliwright run --self-managed-app 'true' --device-id 'DEVICE_ID' --test '.fliwright/tests/startup.test.ts' --json
```

### Record confirmed tested-build metadata

```sh
cat > 'fliwright-run-input.json' <<'JSON'
{
  "vmUrl": "$VM_URL",
  "test": ".fliwright/tests/checkout.test.ts",
  "release": {
    "app": "My App",
    "version": "2.8.0",
    "build": "20800",
    "commit": "TESTED_COMMIT",
    "platform": "iOS",
    "environment": "staging"
  }
}
JSON
fliwright run --input 'fliwright-run-input.json' --json
```

## Result

With --json, read the versioned envelope’s ok and data fields. The following describes data, not the outer envelope. “(data)” means a value returned directly, not a wrapper property.

| Data field / variant | Meaning |
| --- | --- |
| passed / totalTests / passedTests / failedTests | Business test outcome and counts. |
| results | Per-test outcomes and durations. |
| runnerErrors | Collection, process or runtime failures, distinct from assertions. |
| failures | Assertion context and evidence. |
| artifacts | runId, outputDir and report/manifest/screenshot/timeline paths. |
| release | Explicit tested-build metadata supplied by the caller and saved in canonical report.json, including failed runs and portable exports. This is not binary provenance attestation. |
| device | Snapshot of the automatically or explicitly selected device when available, including id, name, model, platform, kind and osVersion. Saved in report.json and portable exports. Attach runs may omit this field. |

## Effects and failure handling

Registry effects: `app`, `run-artifacts`. These are coarse declarations; the behavior section explains actual reads/writes.

Use [exit codes and recovery](./common.md#exit-codes-and-recovery). Retain data on nonzero exit because it can contain failure evidence or partial results. Correct input errors before retrying; for session mutations query the operation journal before retrying an uncertain response.

## Exact input schema

```json
{
  "type": "object",
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1
    },
    "selfManagedApp": {
      "type": "boolean",
      "description": "Let the test fixtures manage the app lifecycle and start without an initial VM Service."
    },
    "target": {
      "type": "string",
      "minLength": 1
    },
    "flutterArgs": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "keepAppAlive": {
      "type": "boolean"
    },
    "test": {
      "type": "string",
      "minLength": 1
    },
    "testName": {
      "type": "string",
      "minLength": 1
    },
    "caseSelection": {
      "type": "object",
      "properties": {
        "caseId": {
          "type": "string",
          "pattern": "^[a-f0-9]{64}$"
        },
        "file": {
          "type": "string",
          "minLength": 1
        },
        "titlePath": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "minItems": 1
        },
        "duplicateIndex": {
          "type": "integer",
          "minimum": 0
        }
      },
      "required": [
        "caseId",
        "file",
        "titlePath",
        "duplicateIndex"
      ],
      "additionalProperties": false
    },
    "vmUrl": {
      "type": "string",
      "minLength": 1
    },
    "reporter": {
      "type": "string",
      "enum": [
        "pretty",
        "json",
        "junit"
      ]
    },
    "timeout": {
      "type": "integer",
      "exclusiveMinimum": 0
    },
    "screenshot": {
      "type": "string",
      "enum": [
        "file",
        "base64",
        "off"
      ]
    },
    "recordingMode": {
      "type": "string",
      "enum": [
        "standard",
        "full",
        "off"
      ]
    },
    "output": {
      "type": "string",
      "minLength": 1
    },
    "junitOutput": {
      "type": "string",
      "minLength": 1
    },
    "runsRoot": {
      "type": "string",
      "minLength": 1
    },
    "scenario": {
      "type": "string",
      "minLength": 1
    },
    "release": {
      "type": "object",
      "properties": {
        "app": {
          "type": "string",
          "minLength": 1
        },
        "version": {
          "type": "string",
          "minLength": 1
        },
        "build": {
          "type": "string",
          "minLength": 1
        },
        "commit": {
          "type": "string",
          "minLength": 1
        },
        "platform": {
          "type": "string",
          "minLength": 1
        },
        "environment": {
          "type": "string",
          "minLength": 1
        }
      },
      "additionalProperties": false
    },
    "testAppFinish": {
      "type": "string",
      "enum": [
        "reset-home",
        "keep-alive"
      ],
      "description": "Return a reusable app home after testing or keep its final screen."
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
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

Refresh the installed contract with `fliwright schema run --json`. That command describes the envelope; it does not enforce a full command-specific data schema.

## Related commands

- [catalog](./command-catalog.md) — Collect configured suite files, named scenarios and dynamically registered Vitest cases without starting Flutter or running test/hook bodies.
- [devices list](./command-devices.list.md) — Discover local iOS and Android physical devices and simulators without a running app.
- [doctor](./command-doctor.md) — Check local tooling, configuration and the Flutter automation connection.
- [app interact](./command-app.interact.md) — Perform one tap, text entry, navigation, wait, drag or extended action.
- [scenario list](./command-scenario.list.md) — List named scenarios declared in project configuration.
- [artifacts report](./command-artifacts.report.md) — Generate an offline App release test review report grouped by GitLab Item.
- [artifacts failures](./command-artifacts.failures.md) — Extract saved assertion failures and runner errors from a run.
- [artifacts export](./command-artifacts.export.md) — Export a saved run and its referenced evidence to a directory.
- [Command index](./index.md)
