# Fliwright Agent Contract

Fliwright is a TypeScript-scripted Flutter automation runtime. A Dart VM-Service
bridge (`fliwright_bridge`) runs inside the app, `@fliwright/core` drives it,
and Vitest, CLI, VS Code, and Riverpod packages integrate with that core.
Tests are scripts plus assertions; scripts can also perform arbitrary app tasks.

This file is level 0 of the repository Harness. Read it for every task. Open
only the one linked level-1 document that matches the work; do not preload
`harness/`, `docs/`, or their indexes. The complete navigation model lives in
[harness/README.md](./harness/README.md).

## Always Apply

- TypeScript is ESM, strict, Node16 resolution, and ES2022. Put source in `src`,
  export public APIs from `src/index.ts`, use `.js` in relative imports, and use
  PascalCase types/classes, camelCase values/functions, and `*.test.ts` tests.
- Dart uses standard `dart format`: two spaces, snake_case filenames, PascalCase
  classes, and camelCase members.
- Keep changes in their owning package. Do not commit `dist`, Flutter-generated
  files, local VM-service URLs, device configuration, or secrets.
- Keep fixtures deterministic. Add a regression test for selector, protocol, CLI
  command, or code-generation changes.
- Reusable automation environments use named, composed `TestScenario` declarations.
  Authenticated business tests seed app-owned auth state through `auth.seedLoggedIn`,
  never real login, CAPTCHA bypasses, or generic Riverpod auth overrides; see
  `harness/memory/ledger/2026-08-15-composable-test-scenarios.md`.
- Do not add compatibility paths for behavior that the current design replaces,
  unless backward compatibility is explicitly requested.
- UI design preference: avoid decorative colored outlines, status edge stripes,
  and colored group underlines. Use spacing, subtle fills, text and icons for
  hierarchy, status and selection. Reserve rings for keyboard focus.
- For every new or changed Cloud UI, follow the [Cloud layout and theme standard](./docs/fliwright-theme.md).
  Reuse the full-width workspace and compact, aligned toolbars. Place actions
  at the level they control and keep repeated information in a shared view.
- When adding a Cloud feature, review the [existing WebMCP tools](./packages/fliwright-cloud/src/webmcp-contracts.ts)
  and assess whether the feature requires updating an existing tool or adding
  a new one.
- `docs/features/` is generated implementation reference. Do not edit it by hand;
  regenerate it with `/document-features` after significant stable source changes.
- Do not add, remove, or upgrade a framework/dependency outside
  `harness/stack/framework.json`; do not add a cross-package import outside
  `harness/architecture/dependency-rules.json`.

## Verify

- TypeScript: `pnpm install` after dependency changes; use `pnpm build`,
  `pnpm test`, and `pnpm lint`. Scope a package with
  `pnpm --filter @fliwright/core test`.
- Dart: use `melos bootstrap`, `melos run analyze`, and `melos run test`.
- Run `node scripts/verify-harness.mjs` for dependency, framework, module-boundary, or
  shared-memory changes.
- E2E smoke requires a Flutter VM service:
  `FLIWRIGHT_VM_SERVICE_URL=... pnpm --filter @fliwright/e2e-tests test:smoke`.
- The "exio app" is `/Users/leo.he/projects/exio/exio_app`.

## Open On Demand

| Need | Open exactly this first |
| --- | --- |
| Package ownership, change impact, or source/test locations | [harness/architecture/README.md](./harness/architecture/README.md) |
| Cross-package import, capability, or dependency direction | [harness/architecture/README.md](./harness/architecture/README.md) |
| Approved framework, package, or Dart dependency | [harness/stack/README.md](./harness/stack/README.md) |
| Detailed quality gates or command selection | [harness/constraints/quality.md](./harness/constraints/quality.md) |
| VM service URL, runtime state, or environment setup | [harness/memory/runtime-configuration.md](./harness/memory/runtime-configuration.md) |
| Create or promote durable shared learning | [harness/memory/ledger/README.md](./harness/memory/ledger/README.md) |
| Which capabilities are currently implemented | [harness/capabilities/README.md](./harness/capabilities/README.md) |
| Current API or implemented behavior | [docs/README.md](./docs/README.md) |
| Product requirements, a feature design, or an implementation plan | [harness/specs/README.md](./harness/specs/README.md) |
| Commit or pull request work | [harness/workflows/delivery.md](./harness/workflows/delivery.md) |
| Existing code/docs conflict with the intended behavior | [harness/memory/development-conflict-policy.md](./harness/memory/development-conflict-policy.md) |

Each linked document may route to a narrower leaf document. Follow that route
instead of reading sibling files or a whole directory.

## Feature Documentation

AI-consumable implementation documentation lives in `docs/features/`.

- Start at [docs/features/index.md](./docs/features/index.md) for package and CLI routing.
- Package APIs have generated overviews and detailed source-derived pages.
- Cross-cutting pipeline pages trace runtime, recording, scenarios, leases and artifacts.

Regenerate affected feature documentation with `/document-features` after significant stable source changes.
