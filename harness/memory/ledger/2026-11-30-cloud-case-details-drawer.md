# Cloud test case details use the shadcn Drawer

- Status: accepted
- Date: 2026-11-30
- Scope: @fliwright/cloud web console
- Evidence: `packages/fliwright-cloud/src/web/components/ui/drawer.tsx`, `packages/fliwright-cloud/tests/projects.test.ts`, [shadcn Drawer](https://ui.shadcn.com/docs/components/base/drawer)
- Changed-Files: `packages/fliwright-cloud/package.json`, `packages/fliwright-cloud/src/web/components/ui/drawer.tsx`, `packages/fliwright-cloud/src/web/Projects.tsx`, `packages/fliwright-cloud/tests/projects.test.ts`
- Supersedes: none

## Decision

For the current implementation and usage, see [Cloud list and detail views use WorkspaceSplit](2026-12-02-cloud-workspace-split.md). The Drawer decision below records the previous implementation.

Use the shadcn Base UI Drawer with `modal={false}` and `disablePointerDismissal` for test case details. The case list stays interactive while the drawer is open, and its scan version can change independently of the displayed case. Look up run records using the scan shown in each view. Keep the workspace header and catalog controls accessible above the drawer.

The drawer body scrolls independently so the title, close control, and run actions remain available for long descriptions. Use the most recently selected case ticket as the drawer's final focus target. Clear the selected case after the dismissal transition completes, unless the drawer has already reopened.
