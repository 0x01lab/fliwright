# Running focused Flutter tests

Use [Flutter app TDD](../../fliwright-tdd/SKILL.md) for deciding what to test, when to change the app and what counts as red or green. Run the project-local CLI from the Flutter project root.

## Choose execution by need

For one run, use `fliwright run --test <file> --scenario <name> --json`. Open a
persistent session only when repeated inspection, synchronization and focused
reruns benefit from a retained runtime. Read the installed command schema before
using a flag; the references below describe the current lifecycle.

- [List project sessions](commands/command-session.list.md) before using
  [session open](commands/command-session.open.md). Fliwright Server may return
  an existing connection. Check `tdd status --session "$SESSION_ID" --json`.
  A new managed launch starts TDD automatically. On an attachment without a
  runtime, call [tdd start](commands/command-tdd.start.md). Coordinate with
  the owner before changing an existing focus or scenario.
- [Focus](commands/command-tdd.focus.md) the authored file explicitly. Optional
  `testName` is literal, including punctuation; a full name uses `Suite > test`.
  Omit it to run the selected file. Change focus when switching behavior slices.
- After a Dart edit, [cycle](commands/command-tdd.cycle.md) with explicit reload
  or restart, or `sync: auto` with the actual changed paths. Attach mode cannot
  hot restart; choose managed ownership when structural changes require it.
- Select a declared [scenario](commands/command-tdd.scenario.md) for future
  attempts. Fixtures apply it before each attempt, including retries.
- Inspect returned failure context and timeline. Use offline
  [artifact failures](commands/command-artifacts.failures.md) and
  [artifact timeline](commands/command-artifacts.timeline.md) for saved evidence.
  Distinguish missing behavior from environment or test-authoring failures.
- [Reconnect](commands/command-tdd.reconnect.md) after transport disruption.
  After a timeout or lost response, inspect session/operation status before
  starting another mutation. Reacquire UI refs after app restart.
- [Stop](commands/command-tdd.stop.md) only the runtime you started. Close
  your own session once no other client needs it. Leave the server running.

For a finite sync-and-test operation, `tdd cycle --file <file>` starts and stops
its own runtime. Use `run` for broader regression verification. Persistent
execution is an optimization, not a prerequisite for TDD.
