# Worker charts use reported data and Cloud theme tokens

- Status: accepted
- Date: 2026-12-03
- Scope: @fliwright/cloud browser administration
- Evidence: `packages/fliwright-cloud/tests/worker-diagnostics-ui.test.ts`, `packages/fliwright-cloud/tests/web-routing.test.ts`, `packages/fliwright-cloud/src/WorkerDiagnosticsStore.ts`
- Changed-Files: `harness/stack/framework.json`, `packages/fliwright-cloud/package.json`, `packages/fliwright-cloud/src/web/components/ui/chart.tsx`, `packages/fliwright-cloud/src/web/WorkerHostCharts.tsx`, `packages/fliwright-cloud/src/web/WorkerHostDetails.tsx`, `packages/fliwright-cloud/src/web/app.tsx`, `packages/fliwright-cloud/tests/worker-diagnostics-ui.test.ts`, `packages/fliwright-cloud/tests/web-routing.test.ts`, `scripts/generate-feature-docs.mjs`
- Supersedes: none

## Decision

Use the shadcn Chart container with Recharts 3.8.0 and a `react-is` peer that matches the Cloud React runtime. Reference Cloud theme tokens directly so chart colors work with the existing content security policy.

Worker diagnostics store the latest report per service session. Draw memory and event-loop latency trends from distinct reports seen while the selected host and session are open. Keep the latest 30 samples in the browser and reset them when the session changes. Component, device, and slot doughnut charts represent the latest report and retain visible labels, counts, and percentages alongside the chart.
