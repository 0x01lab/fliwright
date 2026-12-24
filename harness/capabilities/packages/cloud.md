---
package: "@fliwright/cloud"
path: "packages/fliwright-cloud"
source_fingerprint: "813edb6fb02b8379a12169071f85c54d62c43efc729d348d75e6cae9ae3ed135"
generated: true
---

# Cloud Capabilities

## Responsibility

Own centralized scheduling, device policy management, report storage and browser administration.

## Boundary

### May Depend On

- `@fliwright/core`
- `@fliwright/cli`
- `@fliwright/cloud-protocol`

### Must Not Own

- `host device discovery`
- `local test execution`
- `device reset policies`

## Owned Capabilities

- `cloud queue and leases`
- `device registry and administration`
- `report storage and replay`

## Package Entrypoints

- `.`

## Binary Entrypoints

- `fliwright-cloud`

## Public Exports

- `CloudServerOptions`
- `CloudStore`
- `createCloudServer`
- `CycleSummary`
- `initializeCloud`
- `loadServerConfig`
- `PlanReport`
- `ReleasePages`
- `ReleasePagesConfig`
- `ReleasePublication`
- `ReportStore`
- `ReportView`
- `Role`
- `TestPlanStore`
- `WorkerDiagnosticsStore`
- `WorkerTimelineStore`

## Source Anchors

- `packages/fliwright-cloud/src/CloudStore.ts`
- `packages/fliwright-cloud/src/GitLabPlanImport.ts`
- `packages/fliwright-cloud/src/PlanScope.ts`
- `packages/fliwright-cloud/src/ProjectSecureFiles.ts`
- `packages/fliwright-cloud/src/ReleasePages.ts`
- `packages/fliwright-cloud/src/ReportStore.ts`
- `packages/fliwright-cloud/src/TestPlanStore.ts`
- `packages/fliwright-cloud/src/WorkerDiagnosticsStore.ts`
- `packages/fliwright-cloud/src/WorkerTimelineStore.ts`
- `packages/fliwright-cloud/src/catalog-scan-status.ts`
- `packages/fliwright-cloud/src/config.ts`
- `packages/fliwright-cloud/src/deployment.ts`
- `packages/fliwright-cloud/src/device-events.ts`
- `packages/fliwright-cloud/src/http/context.ts`
- `packages/fliwright-cloud/src/http/dto.ts`
- `packages/fliwright-cloud/src/http/guards.ts`
- `packages/fliwright-cloud/src/http/request.ts`
- `packages/fliwright-cloud/src/http/routes/devices.ts`
- `packages/fliwright-cloud/src/http/routes/legacy.ts`
- `packages/fliwright-cloud/src/http/routes/projects.ts`
- `packages/fliwright-cloud/src/http/routes/requests.ts`
- `packages/fliwright-cloud/src/http/routes/run-reports.ts`
- `packages/fliwright-cloud/src/http/routes/service.ts`
- `packages/fliwright-cloud/src/http/routes/static.ts`
- `packages/fliwright-cloud/src/http/routes/worker-channel.ts`
- `packages/fliwright-cloud/src/http/routes/workers.ts`
- `packages/fliwright-cloud/src/http/types.ts`
- `packages/fliwright-cloud/src/index.ts`
- `packages/fliwright-cloud/src/main.ts`
- `packages/fliwright-cloud/src/project-setup.ts`
- `packages/fliwright-cloud/src/request-board.ts`
- `packages/fliwright-cloud/src/server.ts`
- `packages/fliwright-cloud/src/test-plan-configurations.ts`
- `packages/fliwright-cloud/src/test-plan-contracts.ts`
- `packages/fliwright-cloud/src/test-plan-migration.ts`
- `packages/fliwright-cloud/src/test-plan-routes.ts`
- `packages/fliwright-cloud/src/web/BranchCatalogCases.tsx`
- `packages/fliwright-cloud/src/web/CaseDeck.tsx`
- `packages/fliwright-cloud/src/web/Devices.tsx`
- `packages/fliwright-cloud/src/web/ExecutionReport.tsx`
- `packages/fliwright-cloud/src/web/ListCard.tsx`
- `packages/fliwright-cloud/src/web/ListTable.tsx`
- `packages/fliwright-cloud/src/web/OverviewCharts.tsx`
- `packages/fliwright-cloud/src/web/PageBreadcrumb.tsx`
- `packages/fliwright-cloud/src/web/PlanCases.tsx`
- `packages/fliwright-cloud/src/web/ProjectNavigation.tsx`
- `packages/fliwright-cloud/src/web/ProjectSecureFiles.tsx`
- `packages/fliwright-cloud/src/web/ProjectWorkers.tsx`
- `packages/fliwright-cloud/src/web/Projects.tsx`
- `packages/fliwright-cloud/src/web/QueueBoard.tsx`
- `packages/fliwright-cloud/src/web/Replay.tsx`
- `packages/fliwright-cloud/src/web/ReportListWorkspace.tsx`
- `packages/fliwright-cloud/src/web/ReportSheet.tsx`
- `packages/fliwright-cloud/src/web/RequestActivity.tsx`
- `packages/fliwright-cloud/src/web/RequestMonitor.tsx`
- `packages/fliwright-cloud/src/web/RequestPhases.tsx`
- `packages/fliwright-cloud/src/web/RunWorkspace.tsx`
- `packages/fliwright-cloud/src/web/ScenarioBuilder.tsx`
- `packages/fliwright-cloud/src/web/Screenshot.tsx`
- `packages/fliwright-cloud/src/web/StatusBadge.tsx`
- `packages/fliwright-cloud/src/web/TestBoard.tsx`
- `packages/fliwright-cloud/src/web/TestCases.tsx`
- `packages/fliwright-cloud/src/web/TestPlanEditor.tsx`
- `packages/fliwright-cloud/src/web/TestPlans.tsx`
- `packages/fliwright-cloud/src/web/TimeTimeline.tsx`
- `packages/fliwright-cloud/src/web/WebMcpConfirmation.tsx`
- `packages/fliwright-cloud/src/web/WorkerDiagnostics.tsx`
- `packages/fliwright-cloud/src/web/WorkerExecutionTimeline.tsx`
- `packages/fliwright-cloud/src/web/WorkerHostCharts.tsx`
- `packages/fliwright-cloud/src/web/WorkerHostDetails.tsx`
- `packages/fliwright-cloud/src/web/WorkerPairing.tsx`
- `packages/fliwright-cloud/src/web/WorkspaceAlerts.tsx`
- `packages/fliwright-cloud/src/web/WorkspaceHeader.tsx`
- `packages/fliwright-cloud/src/web/WorkspaceReturn.tsx`
- `packages/fliwright-cloud/src/web/WorkspaceSplit.tsx`
- `packages/fliwright-cloud/src/web/WorkspaceStatus.tsx`
- `packages/fliwright-cloud/src/web/api-contracts.ts`
- `packages/fliwright-cloud/src/web/app.tsx`
- `packages/fliwright-cloud/src/web/components/ui/alert.tsx`
- `packages/fliwright-cloud/src/web/components/ui/badge.tsx`
- `packages/fliwright-cloud/src/web/components/ui/breadcrumb.tsx`
- `packages/fliwright-cloud/src/web/components/ui/button.tsx`
- `packages/fliwright-cloud/src/web/components/ui/card.tsx`
- `packages/fliwright-cloud/src/web/components/ui/chart.tsx`
- `packages/fliwright-cloud/src/web/components/ui/checkbox.tsx`
- `packages/fliwright-cloud/src/web/components/ui/dialog.tsx`
- `packages/fliwright-cloud/src/web/components/ui/drawer.tsx`
- `packages/fliwright-cloud/src/web/components/ui/dropdown-menu.tsx`
- `packages/fliwright-cloud/src/web/components/ui/empty.tsx`
- `packages/fliwright-cloud/src/web/components/ui/input.tsx`
- `packages/fliwright-cloud/src/web/components/ui/label.tsx`
- `packages/fliwright-cloud/src/web/components/ui/native-select.tsx`
- `packages/fliwright-cloud/src/web/components/ui/navigation-menu.tsx`
- `packages/fliwright-cloud/src/web/components/ui/resizable.tsx`
- `packages/fliwright-cloud/src/web/components/ui/skeleton.tsx`
- `packages/fliwright-cloud/src/web/components/ui/slider.tsx`
- `packages/fliwright-cloud/src/web/components/ui/sonner.tsx`
- `packages/fliwright-cloud/src/web/components/ui/table.tsx`
- `packages/fliwright-cloud/src/web/components/ui/tabs.tsx`
- `packages/fliwright-cloud/src/web/components/ui/textarea.tsx`
- `packages/fliwright-cloud/src/web/data.ts`
- `packages/fliwright-cloud/src/web/lib/utils.ts`
- `packages/fliwright-cloud/src/web/main.tsx`
- `packages/fliwright-cloud/src/web/project-identity.ts`
- `packages/fliwright-cloud/src/web/query.tsx`
- `packages/fliwright-cloud/src/web/replay-model.ts`
- `packages/fliwright-cloud/src/web/request-activity.ts`
- `packages/fliwright-cloud/src/web/run-source.ts`
- `packages/fliwright-cloud/src/web/scan-activity.ts`
- `packages/fliwright-cloud/src/web/scenario-builder.ts`
- `packages/fliwright-cloud/src/web/ui.tsx`
- `packages/fliwright-cloud/src/web/useRequestEvents.ts`
- `packages/fliwright-cloud/src/web/webmcp-page-context.ts`
- `packages/fliwright-cloud/src/web/webmcp.ts`
- `packages/fliwright-cloud/src/web/worker-timeline-labels.ts`
- `packages/fliwright-cloud/src/webmcp-contracts.ts`
- `packages/fliwright-cloud/src/webmcp-routes.ts`
- `packages/fliwright-cloud/src/worker-control.ts`
