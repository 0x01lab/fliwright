# Documentation Guide

Documentation is split by purpose. Follow the smallest path that answers the
active question; this directory is not intended as a reading list.

| Need | Open |
| --- | --- |
| Repository operating rules, memory, boundaries, or delivery process | [../harness/README.md](../harness/README.md) |
| Product scope | [PRD.md](./PRD.md) |
| Integrate Fliwright with Codex or an AI coding agent | [Codex integration guide](./codex-integration.md) (中文；开发者接入与 Agent 执行约定) |
| Start, inspect or stop Fliwright Server and reuse a project session | [CLI lifecycle](../packages/fliwright-cli/README.md#shared-local-server) · [Codex 操作指南](./codex-integration.md#本机服务与共享会话) |
| CLI command usage, examples and Skill workflows | [CLI task and command index](../.agents/skills/fliwright-cli-workflows/references/commands/index.md) (tracked and bundled with the Skill) |
| Require Android or iOS, reuse a device or boot a simulator | [Platform selection](./codex-integration.md#指定测试平台与自动选择模拟器) · [Vitest declarations](../packages/fliwright-vitest/README.md#require-a-mobile-platform) |
| Choose how VS Code tests connect to, launch, or close the app | [VS Code test app lifecycle](../packages/fliwright-vscode/README.md#test-app-lifecycle) |
| Current implemented API or behavior | A known page in [`features/`](./features/), or [`features/index.md`](./features/index.md) only to find an unknown owner |
| Reuse shared Mock responses with GitLab Item-specific test data | [Shared and Item mock rule sets](./mock-rule-sets.md) |
| Assert HTTP response fields and user-visible results | [Vitest response assertions](../packages/fliwright-vitest/README.md#assert-an-http-response) and [Dio bridge setup](../packages/fliwright-bridge/README.md#capture-dio-responses) |
| Automate native UI, system permission prompts and mixed Flutter/native tests | [Native testing guide](./native-testing.md) (中文；配置、定位、场景、执行与故障排查) |
| Design rationale or historical plan | [../harness/specs/README.md](../harness/specs/README.md) |
| Publishing a release | [release/publishing.md](./release/publishing.md) |
| Compatibility and supported platforms | [release/compatibility.md](./release/compatibility.md) |
| Migrating from earlier pre-release surfaces | [release/migration.md](./release/migration.md) |
| Security model and safe deployment | [release/security.md](./release/security.md) |
| Troubleshooting VM Service, bridge, artifacts, or shared sessions | [release/troubleshooting.md](./release/troubleshooting.md) |

## Documentation States

- `features/`: generated implementation reference. Start with the known
  package README, API page, or pipeline page. Use `features/index.md` only to
  discover an unknown owner; never load it by default. Do not hand-edit these
  generated pages; regenerate them with `/document-features` after significant
  stable source changes.
- `superpowers/specs/`: design records. They explain why and intended behavior,
  but may be superseded by implementation.
- `superpowers/plans/`: historical execution records. Read only the plan for the
  feature being changed.
- `plans/`: focused operational or project plans.
- `release/`: release-specific procedures.

Keep hand-authored product, specification, and release documents aligned with
the current source.
