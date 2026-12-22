---
name: fliwright-agent-memory
description: Reuse verified Flutter app behavior, stable controls and operating constraints across Fliwright tasks. Use the exploration notebook for page maps and visit history.
---

# Fliwright Agent Memory

Use this Skill together with `fliwright-cli-workflows` when an agent explores or operates an app and prior UI discoveries could help future tasks.

Read the memory rules and entry schema in [references/memory-format.md](references/memory-format.md) before accessing project memory. Keep personal knowledge in the target app’s machine-local runtime directory. The [exploration notebook](../fliwright-exploration/SKILL.md) owns paths, screenshots, visits and pending branches. Refer to a stable page location when recording a reusable lesson.

At task start, inspect the small index and load only relevant entries. Verify current app and UI state before acting on recalled knowledge. During long tasks, save a sanitized checkpoint when a reusable discovery is at risk of leaving context. Before the final response, review the commands and results from this task, save only useful new evidence, and re-read changed files to confirm them.

Do not create an entry just to log that a task happened. Distinguish observed facts from a checked task goal. Never preserve raw CLI output, full snapshots, snapshot refs, runtime IDs, credentials, VM URLs, or real user-entered values. Follow the format reference for evidence, sanitization, stale knowledge, and interrupted tasks.
