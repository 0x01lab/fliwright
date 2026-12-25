# Cloud 管理后台资源与路由契约

日期：2026-12-09。状态：Phase 0，提议；本文只定义目标契约，不改变现有行为。

关联：[ADR 0017](../../adr/0017-establish-one-cloud-admin-resource-contract.md)、[Cloud 测试计划与报告架构](./2026-11-30-cloud-test-plan-report-architecture.md)、[Cloud 项目导航设计](./2026-11-22-cloud-project-navigation-design.md)。

## 0. 决策摘要

| 编号 | 决策 |
| --- | --- |
| D1 | `Project` 是唯一项目实体；`ApplicationTarget` 只保留为只读兼容投影，不再新增 `target` 路由。 |
| D2 | 项目列表的范围来自 URL 路径参数 `projectId`。保留全局直链的任务和报告详情从已授权的资源解析项目归属。 |
| D3 | “报告”拆成两个稳定词：`run-reports`（RunBundle 执行证据）与 `plan-reports`（Test Report）。不再用裸 `reports` 指代任一方。 |
| D4 | 所有列表使用同一种分页包，所有错误使用同一种错误包。 |
| D5 | 权限判断收敛为一套命名 guard；每条路由在入口处声明一次，不在 handler 内部散落 kind 判断。 |
| D6 | 实时能力分两类：可回放的事件日志，以及无 payload 的失效流；轮询只是兜底。 |
| D7 | 前端一个屏幕一个 canonical URL；旧 URL 只做重定向，不再保留第二套页面入口。 |
| D8 | 路由模块、DTO、query key 和事件都按领域归属；Web 不得引用服务端 Store 的返回类型。 |
| D9 | 旧接口只做带弃用头的 alias，按 Phase 4 删除，不维护第二套实现。 |

## 1. 范围

覆盖 `@fliwright/cloud` 的 HTTP API、浏览器 URL、SSE 实时流和管理后台的数据读取方式。不覆盖 Worker 协议内部格式、报告文件格式、WebMCP 工具的参数定义（它们已有独立契约），也不覆盖 GitLab/CLI 客户端之外的第三方集成。

## 2. 资源与唯一事实源

| 资源 | 领域术语 | 唯一读取入口 | 兼容/遗留 |
| --- | --- | --- | --- |
| 项目 | `Project` | `GET /api/projects`、`GET /api/projects/:projectId` | `GET /api/targets` 只读投影；`GET /api/admin/targets` 待删除 |
| 运行 | `TestRequest` | `GET /api/requests`、`GET /api/requests/:requestId` | 全局 `POST /api/requests` 待删除 |
| 执行尝试 | `ExecutionAttempt` | 随 request 详情返回 | — |
| 执行证据 | `RunBundle` / RunReport | `GET /api/run-reports`、`/api/run-reports/:reportId` | `/api/reports`、`/api/shared/reports` 待删除 |
| 扫描目录 | `TestCatalog` / `CatalogScan` | `/api/projects/:projectId/scans`、`.../catalogs`；跨项目用例 `GET /api/test-cases` | — |
| 测试计划 | `TestPlan` | `/api/projects/:projectId/test-plans`；跨项目列表 `GET /api/test-plans` | — |
| 回归集 | `RegressionSet` | `/api/projects/:projectId/regression-sets` | — |
| 测试轮次 | `TestCycle` | `/api/projects/:projectId/test-plans/:planId/cycles` | — |
| 计划报告 | `TestReport` / `PlanReport` | `/api/plan-reports`、`/api/plan-reports/:reportId` | 项目内 detail 路径待删除 |
| 设备 | `ManagedDevice` | `GET /api/devices`、`GET /api/devices/:deviceId` | — |
| Worker | `ExecutionWorker` / `ExecutionSlot` | `GET /api/workers` | — |
| 用户与角色 | `TeamRole`（member/operator/admin） | `GET /api/me` | — |

规则：

- 服务端是唯一写入方；浏览器不把本地推导状态当作权威状态。
- 一个资源只允许一个“列表 + 详情”读取入口；项目过滤用查询参数，资源归属用路径参数。
- 新的 DTO 不得包含 `webhookSecretDigest`、Bearer token、代理 secret、发布 token 或任何只用于服务端比对的摘要。

## 3. API 契约

### 3.1 通用规则

- 所有 JSON API 以 `/api` 开头；静态 SPA 兜底只处理非 `/api` 的 GET。
- 项目内的创建、修改、删除使用 `/api/projects/:projectId/...`；跨项目读取使用全局集合 + `projectId` 过滤。
- 路径参数名固定：`projectId`、`requestId`、`reportId`、`planId`、`cycleId`、`scanId`、`catalogId`、`deviceId`、`workerId`、`slotId`、`pairingId`、`shareId`、`publicationId`。
- 客户端可重试的创建操作接受 `Idempotency-Key`：提交运行、触发扫描、创建轮次、执行轮次、发布计划报告、重跑、创建分享。服务端按 actor + scope 去重。
- 动作型端点使用子资源：`/cancel`、`/rerun`、`/recover`、`/pause`、`/execute`、`/ready`、`/commit`、`/reviews`。不要用动词作为一级资源。
- 状态码：`201` 返回创建后的 DTO；`202` 返回 `{ accepted: true, ... }`；`204` 无响应体；错误使用第 3.4 节。
- 浏览器写操作必须校验 `Origin === publicUrl.origin`；Worker 凭据不得访问团队或管理路由。

### 3.2 Canonical 路由表

权限代码：`PUB` 无身份；`TEAM` 浏览器或 CI，角色 ≥ member；`BROWSER` 仅浏览器；`OPERATOR` 浏览器 operator/admin；`ADMIN` 浏览器 admin；`WORKER` Worker 凭据；`UPLOAD` 发布上传 token；`SHARE` 分享会话或团队；`OWN` 请求归属范围（CI 仅本人提交，浏览器为团队范围）。

#### 身份、服务与静态资源

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/healthz` | PUB | 健康检查 |
| GET | `/api/me` | TEAM | 当前身份、角色、kind |
| POST | `/api/webhooks/gitlab/:projectId` | PUB | GitLab token + 每分钟限流 |
| POST | `/api/worker/pair` | PUB | 配对码 + 按来源地址/全局限流 |
| GET | `/api/device-events` | BROWSER | 设备失效流，无业务 payload |
| GET | `/*` | PUB | SPA 静态入口；`/api/*` 返回 404 |

#### 项目与配置

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/projects` | TEAM | 项目目录 |
| POST | `/api/projects` | ADMIN | 创建项目 |
| GET | `/api/projects/:projectId` | TEAM | 项目详情 |
| PUT | `/api/projects/:projectId` | ADMIN | 更新项目 |
| DELETE | `/api/projects/:projectId` | ADMIN | 删除项目 |
| GET | `/api/projects/:projectId/workers` | TEAM | 项目 Worker 绑定 |
| PUT | `/api/projects/:projectId/workers` | ADMIN | 更新绑定（带 expectedWorkerIds） |
| GET | `/api/projects/:projectId/secure-files` | ADMIN | 安全文件列表 |
| POST | `/api/projects/:projectId/secure-files` | ADMIN | 上传（二进制） |
| DELETE | `/api/projects/:projectId/secure-files/:fileId` | ADMIN | 删除 |
| GET | `/api/projects/:projectId/status` | TEAM | 就绪状态与阻塞项 |
| POST | `/api/projects/:projectId/ready` | ADMIN | 确认就绪 |
| POST | `/api/projects/:projectId/webhook-secret` | ADMIN | 生成/轮换 |
| DELETE | `/api/projects/:projectId/webhook-secret` | ADMIN | 停用 |
| PUT | `/api/projects/:projectId/auto-run` | ADMIN | 自动运行策略 |

#### 扫描与目录

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/projects/:projectId/scans` | OPERATOR + I | 触发扫描 |
| GET | `/api/projects/:projectId/scans` | TEAM | 扫描记录 |
| GET | `/api/projects/:projectId/scans/:scanId` | TEAM | 扫描详情 |
| POST | `/api/projects/:projectId/scans/:scanId/cancel` | OPERATOR | 取消扫描 |
| GET | `/api/projects/:projectId/catalogs` | TEAM | 目录列表 |
| GET | `/api/projects/:projectId/catalogs/:catalogId` | TEAM | 目录详情 |
| GET | `/api/projects/:projectId/catalogs/:catalogId/case-runs` | BROWSER | 用例最近运行 |
| GET | `/api/test-cases` | TEAM | 跨项目用例列表；每个项目取当前配置的最新 ready 目录 |

#### 运行

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/projects/:projectId/requests` | TEAM + I | 唯一创建入口；body 必须匹配路径 projectId |
| GET | `/api/requests` | BROWSER | 跨项目列表；`projectId`/`state`/`search`/分页 |
| GET | `/api/requests/:requestId` | OWN | 详情 + attempts + reports + queuePosition |
| POST | `/api/requests/:requestId/cancel` | OWN / OPERATOR | member 仅可取消自己的 |
| POST | `/api/requests/:requestId/rerun` | OPERATOR + I | 生成新 request |
| GET | `/api/requests/:requestId/events` | OWN | 事件日志；JSON 或 `text/event-stream` |
| GET | `/api/requests/:requestId/attempts/:attemptId/worker-timeline` | OWN | 时间轴视图 |
| GET | `/api/requests/:requestId/attempts/:attemptId/worker-timeline/events` | OWN | 增量事件 |
| GET | `/api/requests/:requestId/attempts/:attemptId/worker-timeline/logs` | OWN | 日志（可带 spanId） |

#### 看板

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/board` | BROWSER | 分栏快照 |
| GET | `/api/board/totals` | BROWSER | 分栏计数 |
| DELETE | `/api/board/columns/:column` | OPERATOR | 清空一列，保留计划结论 |

#### 执行证据（RunReport）

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/run-reports` | BROWSER | 跨项目列表；`projectId` 过滤、`offset` 分页 |
| GET | `/api/run-reports/:reportId` | TEAM / SHARE | 不可变报告视图 |
| GET | `/api/run-reports/:reportId/file` | TEAM / SHARE | 证据文件 |
| GET | `/api/run-reports/:reportId/shares` | TEAM | 分享记录 |
| POST | `/api/run-reports/:reportId/shares` | BROWSER + I | 生成分享 |
| DELETE | `/api/shares/:shareId` | BROWSER | 撤销分享 |
| POST | `/api/share/exchange` | PUB | Origin 校验；兑换 HttpOnly 会话 |
| GET | `/api/shared/run-reports/:reportId` | SHARE | 只读分享视图 |
| GET | `/api/shared/run-reports/:reportId/file` | SHARE | 分享证据文件 |
| POST | `/api/worker/publications` | WORKER | 创建发布 |
| PUT | `/api/publications/:publicationId/file` | UPLOAD | 上传单个文件 |
| POST | `/api/publications/:publicationId/commit` | UPLOAD | 提交发布 |

#### 测试计划、回归集与轮次

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/projects/:projectId/test-plans/import-gitlab` | BROWSER | 导入 GitLab 计划 |
| GET | `/api/projects/:projectId/test-plans` | BROWSER | 计划列表 |
| GET | `/api/test-plans` | BROWSER | 跨项目计划列表；`projectId` 过滤 |
| POST | `/api/projects/:projectId/test-plans` | BROWSER + I | 创建计划 |
| GET | `/api/projects/:projectId/test-plans/:planId` | BROWSER | 指定 revision 的计划 |
| PUT | `/api/projects/:projectId/test-plans/:planId` | BROWSER | 保存新 revision |
| GET | `/api/projects/:projectId/regression-sets` | BROWSER | 回归集列表 |
| POST | `/api/projects/:projectId/regression-sets` | BROWSER + I | 创建回归集 |
| GET | `/api/projects/:projectId/regression-sets/:setId` | BROWSER | 指定 revision |
| PUT | `/api/projects/:projectId/regression-sets/:setId` | BROWSER | 保存新 revision |
| GET | `/api/projects/:projectId/test-plans/:planId/cycles` | BROWSER | 轮次列表 |
| POST | `/api/projects/:projectId/test-plans/:planId/candidate-scans` | TEAM | 候选扫描 |
| POST | `/api/projects/:projectId/test-plans/:planId/cycles` | TEAM + I | 创建轮次，CI 可用 |
| GET | `/api/projects/:projectId/test-plans/:planId/cycles/:cycleId` | TEAM | 轮次汇总 |
| POST | `/api/projects/:projectId/test-plans/:planId/cycles/:cycleId/execute` | TEAM + I | 执行验证项 |
| POST | `/api/projects/:projectId/test-plans/:planId/cycles/:cycleId/manual` | BROWSER + I | 记录人工验证 |
| POST | `/api/projects/:projectId/test-plans/:planId/cycles/:cycleId/reports` | TEAM + I | 发布计划报告 |

#### 计划报告（PlanReport）

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/plan-reports` | BROWSER | 全局列表；`projectId`/`planId`/`offset` |
| GET | `/api/plan-reports/:reportId` | BROWSER | 报告详情，DTO 含 projectId |
| POST | `/api/plan-reports/:reportId/reviews` | BROWSER + I | 评审决定 |

#### 设备、Worker 与配对

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/devices` | BROWSER | 设备列表 |
| GET | `/api/devices/:deviceId` | BROWSER | 设备详情 |
| PUT | `/api/devices/:deviceId` | OPERATOR | 完整管理配置 |
| GET | `/api/workers` | TEAM | Worker 与槽位摘要 |
| POST | `/api/workers/:workerId/slots/:slotId/recover` | OPERATOR | 槽位恢复 |
| GET | `/api/workers/:workerId/diagnostics` | OPERATOR | 诊断分页 |
| POST | `/api/workers/:workerId/pause` | OPERATOR | 暂停/恢复 |
| GET | `/api/operations` | OPERATOR | 存储容量 + 全局事件 |
| GET | `/api/worker-pairings` | ADMIN | 配对记录 |
| POST | `/api/worker-pairings` | ADMIN | 创建配对码 |
| GET | `/api/worker-pairings/:pairingId` | ADMIN | 配对详情 |
| DELETE | `/api/worker-pairings/:pairingId` | ADMIN | 撤销配对 |

Worker WebSocket 操作（同一连接，非 HTTP 路由；名称与 HTTP 路径同构）：

`/api/worker/assignments`、`/api/worker/diagnostics`、`/api/worker/scans/claim`、`/api/worker/scans/heartbeat`、`/api/worker/scans/pin`、`/api/worker/scans/result`、`/api/worker/scans/failure`、`/api/worker/claim`、`/api/worker/secure-files/read`、`/api/worker/devices`、`/api/worker/heartbeat`、`/api/worker/timeline`、`/api/worker/result`、`/api/worker/finish`、`/api/worker/recover`。

这些操作必须通过 `WorkerOperationContext`（headers、body、identity）调用，不再伪造 `FastifyRequest`。

#### WebMCP

| Method | Path | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/webmcp/tools/:tool` | BROWSER | 工具调用 |
| GET | `/api/webmcp/drafts/:draftId` | BROWSER | 读取确认草稿 |
| POST | `/api/webmcp/drafts/:draftId` | BROWSER | 确认执行 |

### 3.3 权限矩阵规则

- 每条路由在注册处声明一个 guard，或在 handler 第一行调用一个 guard。禁止在 handler 中部再次判断 `kind`。
- 组合权限用命名 guard：`browserOperator`、`browserAdmin`、`teamMember`、`ownRequest`。不要在业务逻辑里手写 `role === 'admin' || role === 'operator'`。
- `team(req)` 允许浏览器与 CI；`browser(req)` 排除 CI；`operator(req)`/`admin(req)` 排除 CI 和 Worker；`worker(req)` 只允许 Worker。
- `OWN` 规则：CI 只能读取/取消自己提交的 request；浏览器 member 读取团队范围，取消仅限自己；operator/admin 可取消任意 request。
- 管理端点必须可审计：新增 `admin` 路由时，必须在路由清单中同时声明 path、method、guard 和 DTO。

### 3.4 响应契约

**成功响应**

```ts
type Page<T> = {
  items: T[];
  total?: number;           // 能低成本计数时提供
  nextOffset: number | null; // null 表示没有下一页
};
```

- 列表统一返回 `Page<T>`；看板是唯一保留分栏结构的例外。
- 时间戳统一为 epoch 毫秒；ID 为不透明字符串。
- `201` 返回创建后的 DTO；`202` 返回 `{ accepted: true, ... }`；`204` 无 body。
- 项目响应统一经过 `toProjectDto()`，不得手写解构删除 secret 字段。

**错误响应**

```ts
type ApiError = {
  code: string;   // 稳定枚举，例如 PROJECT_NOT_READY
  error: string;  // 已脱敏的可读消息
};
```

- HTTP 状态码保持语义；`code` 供客户端分支，不随文案改变。
- 500 只返回通用消息，不返回堆栈或内部路径。
- WebMCP 的 `{ code, error }` 是同一契约的子集，不再单独定义。

**弃用响应头**

旧路由必须返回：

```
Deprecation: true
Sunset: 2027-06-30
Link: </api/run-reports>; rel="successor-version", </docs/superpowers/specs/2026-12-09-cloud-admin-resource-contract.md>; rel="deprecation"
```

具体日期在 Phase 4 前确定（2027-06-30）；未到删除期不得移除 alias。

### 3.5 事件与实时

| 类别 | 端点 | 语义 |
| --- | --- | --- |
| 事件日志 | `GET /api/requests/:requestId/events` | 有 `seq`、支持 `Last-Event-ID` 回放、请求级权限；断线重连补读 |
| 失效流 | `GET /api/device-events` | 无业务 payload；只表示“相关读取模型已变化”，客户端重新查询 |
| 轮询 | 由 query 定义 | 仅作为兜底；间隔集中定义，不在组件里散落 |

规则：

- 领域事件在 Store/Service 的变更点发射；路由不调用 `store.event(...)`。
- 事件日志和失效流是两种语义，不合并成一条“万能 SSE”。
- 浏览器重连周期保持 60 秒以重新校验代理身份；身份失效时服务端结束流。
- 前端 query key 固定为资源维度：`['me']`、`['projects']`、`['project', id, 'status']`、`['requests', filter]`、`['run-reports', filter]`、`['plan-reports', filter]`、`['devices']`、`['workers']`、`['plans', projectId]`。
- Web 只能从 `@fliwright/cloud-protocol` 或本包 `api-contracts.ts` 推断 DTO；禁止 `ReturnType<TestPlanStore['listPlans']>` 这类服务端类型引用。

## 4. 前端 URL 契约

### 4.1 Canonical 映射

| 屏幕 | 当前 | 目标 |
| --- | --- | --- |
| 全局运行看板 | `/`、`/runs`、`/queue` | `/runs` |
| 项目看板 | `/projects/:projectId/kanban` | 保留 `/kanban` |
| 项目目录 | `/projects`、`/targets` | `/projects` |
| 项目测试用例 | `/projects/:projectId/testcases` | 保留 |
| 全局用例列表 | `/test-cases` | 保留 |
| 项目场景 | `/projects/:projectId?view=scenarios` | `/projects/:projectId/scenarios` |
| 项目运行记录 | `/projects/:projectId?view=runs` | `/projects/:projectId/runs` |
| 项目扫描记录 | `/projects/:projectId?view=scans` | `/projects/:projectId/scans` |
| 项目设置 | `/projects/:projectId?view=settings` | `/projects/:projectId/settings` |
| 项目计划 | `/projects/:projectId/plans` | 保留 |
| 计划详情 | `/projects/:projectId/plans/:planId` | 保留 |
| 轮次详情 | `/projects/:projectId/plans/:planId/cycles/:cycleId` | 保留 |
| 全局计划列表 | `/test-plans` | 保留 |
| 计划报告列表 | `/reports`、`/projects/:projectId/reports` | `/plan-reports`、`/projects/:projectId/plan-reports` |
| 计划报告详情 | `/plan-reports/:reportId` | 保留 |
| 执行证据列表 | `/execution-reports` | `/run-reports`、`/projects/:projectId/run-reports` |
| 全局运行历史 | — | `/run-history` |
| 项目概览 | — | `/projects/:projectId/overview` |
| 回归集列表 | 项目计划中的回归集分区 | `/projects/:projectId/regression-sets` |
| 执行证据详情 | `/reports/:reportId` | `/run-reports/:reportId` |
| 分享证据 | `/shared/reports/:reportId` | `/shared/run-reports/:reportId` |
| 运行详情 | `/requests/:requestId` | 保留 |
| 设备 / Worker | `/devices`、`/workers` | 保留 |
| 运行概览 | `/overview` | 保留 |
| WebMCP 确认 | `/webmcp/confirm/:draftId` | 保留 |

### 4.2 路由规则

- 项目列表范围从 `$projectId` 路径参数读取。任务及报告详情的资源 ID 保留全局路径，工作区使用已授权资源提供的项目归属。`targetId` 用于现有旧链接重定向。
- 根路由不得再声明 `view / v / q / state / targetId / createProject / search` 的大杂烩 schema；每个路由在自己的 route module 中声明 `validateSearch`。
- 一个屏幕一个 route module，路由模块只负责 `validateSearch`、loader、`staticData` 和组件挂载；数据读取放在 feature hook/loader 中。
- 旧 URL 用 `beforeLoad` 重定向到 canonical 路径，重定向不渲染第二套页面。
- 项目分区的 `view` 使用路径段，不再用 `?view=` 切换五个页面。
- `staticData.workspacePage`、`staticData.splitWorkspace` 继续作为布局元数据的唯一来源；不要再用 `view` prop 反推页面类型。

### 4.3 目标目录

```text
src/web/
  router.tsx
  routes/
    root.route.tsx
    runs.route.tsx
    projects.route.tsx
    project.route.tsx
    project-testcases.route.tsx
    project-scenarios.route.tsx
    project-runs.route.tsx
    project-scans.route.tsx
    project-settings.route.tsx
    project-plans.route.tsx
    plan-detail.route.tsx
    cycle.route.tsx
    plan-reports.route.tsx
    run-reports.route.tsx
    run-report-detail.route.tsx
    devices.route.tsx
    workers.route.tsx
    overview.route.tsx
  features/
  data/
```

## 5. 迁移与弃用

| Phase | 内容 | 行为变化 |
| --- | --- | --- |
| 0 | 本文 + ADR；确认 canonical 词表和权限矩阵 | 无 |
| 1 | 后端拆 `http/routes/*`、`guards.ts`、`dto.ts`；旧 URL 不变 | 无 |
| 2 | 前端 route modules；canonical URL；`targetId` 移除；旧 URL 重定向 | URL 变化，API 不变 |
| 3 | 引入 TanStack Query；SSE 失效；删除 `useData` | 客户端请求模式变化 |
| 4 | `/api/run-reports` 生效；删除 `/api/reports`、`/api/targets`、`/api/admin/targets`、全局 `POST /api/requests`、项目内 plan-report detail | API 破坏性变化，只保留一个发布周期的 alias |

弃用映射：

| 旧入口 | 新入口 |
| --- | --- |
| `GET /api/targets` | `GET /api/projects`（只读投影） |
| `GET /api/admin/targets` | 删除；需要诊断时用 `GET /api/projects` |
| `POST /api/requests` | `POST /api/projects/:projectId/requests` |
| `GET /api/reports`、`GET /api/reports?targetId=` | `GET /api/run-reports`、`GET /api/run-reports?projectId=` |
| `GET /api/reports/:reportId` | `GET /api/run-reports/:reportId` |
| `GET /api/reports/:reportId/file` | `GET /api/run-reports/:reportId/file` |
| `GET /api/reports/:reportId/shares`、`POST /api/reports/:reportId/shares` | `GET /api/run-reports/:reportId/shares`、`POST /api/run-reports/:reportId/shares` |
| `GET /api/shared/reports/:reportId` | `GET /api/shared/run-reports/:reportId` |
| `GET /api/shared/reports/:reportId/file` | `GET /api/shared/run-reports/:reportId/file` |
| `GET /api/projects/:projectId/plan-reports/:reportId` | `GET /api/plan-reports/:reportId` |
| `GET /api/plan-reports?targetId=` | `GET /api/plan-reports?projectId=` |

迁移规则：

- 旧路由不得新增字段或行为；只转发到新实现。
- 旧路由必须出现在路由清单的 `legacy` 分组中；任何不在清单里的 `/api/targets*` 路由视为回归。
- 删除前必须有一次发布周期同时提供 alias 和弃用头。
- 每个 Phase 合并前，路由清单测试、前端 URL 测试和 `rg targetId` 检查必须通过。

## 6. 验收

Phase 0/1 合并前：

1. **路由清单测试**：从 Fastify 注册表导出 `{ method, path, guard, dto, legacy }`，与本文件的 canonical 表逐条比对；新增路由必须同时更新清单。
2. **旧入口白名单**：`/api/targets`、`/api/admin/targets`、`POST /api/requests`、`/api/reports*` 只能出现在 `legacy` 分组。
3. **权限覆盖**：每个路由都有 guard；`src/server.ts`、`src/http/routes/*` 中不出现内联 `kind ===` 判断。
4. **前端 URL**：`src/web` 中 `targetId` 只出现在 legacy redirect；canonical 链接构造器有测试。
5. **边界**：`src/web/**` 不得 import `src/*Store.ts` 或 `src/server.ts`；`src/http/routes/**` 不得使用 `store.db`。
6. **文档**：`/document-features` 重新生成受影响的 `docs/features/cloud/` 页面。

## 7. 非目标

- 不重写 Fastify、TanStack Router 或 zod。
- 不引入 tRPC、GraphQL、ORM 或微服务拆分。
- 不做一个巨大的 `/api/bootstrap` 聚合端点。
- 不为“实时”新增第三条 SSE 通道；事件日志与失效流的语义已经不同。
- 不在本契约中改变 Worker 协议、报告文件格式或 WebMCP 工具 schema。

## 附录 A：当前路由家族基线

| 家族 | 当前实现位置 | 规模 |
| --- | --- | --- |
| 项目、扫描、设备、Worker、配对、看板、分享 | `packages/fliwright-cloud/src/server.ts` | 64 条注册 |
| 测试计划、回归集、轮次、计划报告 | `packages/fliwright-cloud/src/test-plan-routes.ts` | 20 条注册 |
| WebMCP | `packages/fliwright-cloud/src/webmcp-routes.ts` | 3 条注册 |
| Worker WebSocket 操作 | `packages/fliwright-cloud/src/server.ts` 的 `workerControl` 注册表 | 15 个 operation |
| SPA 静态兜底 | `packages/fliwright-cloud/src/server.ts` | 1 条 catch-all |

## 附录 B：Phase 1 目标模块划分

| 模块 | 责任 |
| --- | --- |
| `http/server.ts` | 组装 Fastify、hooks、error handler、静态资源、close |
| `http/guards.ts` | `PUB` / `TEAM` / `BROWSER` / `OPERATOR` / `ADMIN` / `WORKER` / `OWN` 的实现 |
| `http/dto.ts` | `toProjectDto`、`Page<T>`、`ApiError`、分页参数 |
| `http/routes/projects.ts` | 项目、配置、扫描、目录 |
| `http/routes/requests.ts` | 运行、取消、重跑、时间轴、事件 |
| `http/routes/run-reports.ts` | 执行证据、分享、发布 |
| `http/routes/plans.ts` | 计划、回归集、轮次 |
| `http/routes/plan-reports.ts` | 计划报告、评审 |
| `http/routes/devices.ts` | 设备与失效流 |
| `http/routes/workers.ts` | Worker HTTP、诊断、配对 |
| `http/routes/worker-channel.ts` | Worker WebSocket operation registry |
| `http/routes/webmcp.ts` | WebMCP |
| `http/routes/legacy.ts` | 弃用 alias 与弃用头 |
