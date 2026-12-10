# Cloud list and detail views use WorkspaceSplit

- Status: accepted
- Date: 2026-12-02
- Scope: @fliwright/cloud web console
- Evidence: `packages/fliwright-cloud/src/web/WorkspaceSplit.tsx`, `packages/fliwright-cloud/tests/projects.test.ts`, `packages/fliwright-cloud/tests/web-routing.test.ts`
- Changed-Files: `packages/fliwright-cloud/src/web/WorkspaceSplit.tsx`, `packages/fliwright-cloud/src/web/Projects.tsx`, `packages/fliwright-cloud/src/web/TestPlans.tsx`, `packages/fliwright-cloud/src/web/TestPlanEditor.tsx`, `packages/fliwright-cloud/src/web/app.tsx`, `packages/fliwright-cloud/src/web/WorkspaceAlerts.tsx`, `packages/fliwright-cloud/src/web/workspace.css`, `packages/fliwright-cloud/tests/projects.test.ts`, `packages/fliwright-cloud/tests/web-routing.test.ts`
- Supersedes: `2026-11-30-cloud-case-details-drawer.md`

## Decision

Reuse `WorkspaceSplit` for in-page Cloud workflows that pair a list or other primary content with a detail view or editor. The container keeps the primary content mounted when the secondary view opens, changes, or closes. At `md` and wider, users can drag the separator or focus it and use the arrow keys. Below `md`, an open secondary view fills the content area and the primary view is hidden until the secondary view closes.

## Usage

Import `WorkspaceSplit` and `WorkspacePanelHeader` from `./WorkspaceSplit.js` in the Cloud web package. Pass the primary view as `children` and the optional right-hand view as `secondary`. The caller owns selection and open state. Clear the selection and pass `undefined` as `secondary` to hide the separator and return the full width to the primary view.

| Prop | Use |
| --- | --- |
| `secondaryLabel` | Accessible name of the secondary region. The default is `副视图`. Use a page-specific label such as `用例详情`. |
| `primaryClassName` | Classes for the inner primary content wrapper. Override its layout or padding to fit the page. |
| `secondaryPanelProps` | Pass `defaultSize`, `minSize`, and `maxSize` as percentages of the available panel width. The defaults are `48` for the initial size and `32` for the minimum. The primary panel has a minimum of `34`, so the secondary panel can reach at most `66` in a two-panel layout. |

```tsx
<WorkspaceSplit
  secondaryLabel="用例详情"
  secondaryPanelProps={{ defaultSize: 33 }}
  secondary={selectedCase ? (
    <>
      <WorkspacePanelHeader
        title={selectedCase.title}
        closeLabel="关闭用例详情"
        onClose={closeCase}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <CaseDetails item={selectedCase} />
      </div>
    </>
  ) : undefined}
>
  <CaseList onSelect={openCase} />
</WorkspaceSplit>
```

- Set `staticData.splitWorkspace: true` on Cloud routes that use the full-height split layout. The application shell gives the workspace a bounded height. The alert stack and Sonner toasts float at the bottom right, with toasts positioned above active alerts. Within a nested layout, keep the parent height bounded and allow it to shrink with `min-h-0`.
- Use `WorkspacePanelHeader` for the title and close button. It focuses the heading when mounted and accepts optional `description`, `actions`, and `busy` props. Restore focus to the opening control when closing the panel in the caller. For long views, let the body scroll with `min-h-0 flex-1 overflow-y-auto` and keep footer actions in a `shrink-0` sibling.
- Use `Projects.tsx` as the case-list example. It initializes details at `33%` and keeps selected case data scoped to its own scan while users browse other scans. Use `TestPlans.tsx` as the example for switching the right panel between detail and editor. It uses the shared `48%` initial size.
