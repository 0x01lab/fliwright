# CLI and CI

Read the [CLI task and command index](../../fliwright-cli-workflows/references/commands/index.md) for complete per-command guidance and examples; load only the relevant pages. Discover exact flags with `fliwright schema <command.path> --json`.

```sh
fliwright run --test .fliwright/tests/cart.test.ts --scenario cart-ready --json --junit-output artifacts/junit.xml
fliwright artifacts failures --json
fliwright artifacts timeline example --test-id example --attempt-id example --json
fliwright record --duration 15 --json
```

Use `catalog --json` to check the selected cases' platform requirements. Check [shared sessions](../../fliwright-cli-workflows/references/run-lifecycle.md#shared-sessions) first. When no eligible session supplies an endpoint, omit `--vm-url` and `--device-id` for [automatic app and simulator selection](../../fliwright-cli-workflows/references/run-lifecycle.md#platform-selection). Pin an existing app with `--vm-url` or a managed launch with `--device-id`.

Use the process exit code and JSON `ok` together. Run artifacts are canonical files and remain readable offline. Upload run directories and JUnit XML with `if: always()` in CI. `run` selects a named scenario before every fixture attempt, including retries. `--deadline` requests whole-command cancellation and waits for cleanup.
