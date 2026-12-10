# Keep cross-project directories linked to project detail

- Status: accepted
- Date: 2026-12-10
- Scope: Cloud test case and plan directories
- Evidence: `packages/fliwright-cloud/tests/web-routing.test.ts`, `packages/fliwright-cloud/tests/test-plans.test.ts`, `docs/superpowers/specs/2026-12-09-cloud-admin-resource-contract.md`
- Changed-Files: `packages/fliwright-cloud/src/CloudStore.ts`, `packages/fliwright-cloud/src/TestPlanStore.ts`, `packages/fliwright-cloud/src/http/routes/projects.ts`, `packages/fliwright-cloud/src/test-plan-routes.ts`, `packages/fliwright-cloud/src/web/Devices.tsx`, `packages/fliwright-cloud/src/web/ListTable.tsx`, `packages/fliwright-cloud/src/web/ProjectNavigation.tsx`, `packages/fliwright-cloud/src/web/ProjectWorkers.tsx`, `packages/fliwright-cloud/src/web/Projects.tsx`, `packages/fliwright-cloud/src/web/TestBoard.tsx`, `packages/fliwright-cloud/src/web/TestCases.tsx`, `packages/fliwright-cloud/src/web/TestPlans.tsx`, `packages/fliwright-cloud/src/web/WorkspaceHeader.tsx`, `packages/fliwright-cloud/src/web/api-contracts.ts`, `packages/fliwright-cloud/src/web/app.tsx`, `packages/fliwright-cloud/src/web/components/ui/dropdown-menu.tsx`, `packages/fliwright-cloud/src/web/components/ui/skeleton.tsx`, `packages/fliwright-cloud/src/web/webmcp-page-context.ts`
- Supersedes: none

## Decision

Build the cross-project test case directory from each project's latest ready catalog for the current configuration. Carry project and catalog identity into directory rows so selections can open the correct project view. Use project identity in plan rows as well, and read recent cycle conclusions via the existing cycle summary so directory health follows the same rules as the cycle detail.
