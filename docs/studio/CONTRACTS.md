# Studio 模块接口草案

供 [01–09](README.md) 并行设计和联调。以下字段与消息名是 Studio 内部建议，现有 CLI、Core、Bridge 和 Cloud API 维持各自契约。工程落地后，字段定义、测试样本和生产者、消费者的契约测试一起维护。

## 1. 离线样例与画布接口

首轮使用同一份固定输入。共 8 个页面、8 条有向边，固定截图和视口。位置按列和上、中、下排列，支持以同一输入分别测布局与绘制。

| 列 | 页面 | 出边 |
| --- | --- | --- |
| 1 | Filters 在上，Home 在下 | Filters → Home，Home → Search，Home → Saved |
| 2 | Search 在上，Saved 在下 | Search → Product，Saved → Product |
| 3 | Product 居中 | Product → Cart |
| 4 | Cart 居中 | Cart → Payment，Cart → Delivery |
| 5 | Payment 在上，Delivery 在下 | 无 |

Product 样例使用 `product`、`/product/:id`、`In stock`、`Returning user`。树、检查器和画布都按同一份 ID 与边方向生成。封面稿中的示例文字不作为数据源。真实项目空图与开发样例由不同提供者加载。

| 输入或事件 | 产生 → 消费 | 最小约定 |
| --- | --- | --- |
| `MapSnapshot` | 03 样例或 07 → 02、03 | `projectId, revision, surfaces[], transitions[]`。节点有 `id, title, thumbnailRef?`，边有 `id, fromId, toId`，两端必须存在 |
| `SelectionIntent` | 树或画布 → 02 | `projectId, revision, kind, ids[]`。`kind` 为 `none / surface / transition / path / multiple`。空选清除详情，路径保留顺序 |
| `Viewport` | 03 → 02 | `center, zoom` 使用世界坐标和比例。按项目与工作面保存，避让浮层时区分自动偏移和主动移动 |
| `SelectionAnchor` | 03 → 02 | 当前命中 ID、视口内的矩形与可见性，使用画布左上角为原点的逻辑点。只有当前选择可见时显示锚定工具条 |
| `InspectorDetails` | 样例或 07 → 02 | 来源项目、地图版本、选择和请求 ID，附路由、状态、场景、入边、出边、证据及测试引用。任一标识过期即丢弃回复 |
| `ActionDescriptor` | 业务模块 → 02 | `id, title, icon, placement, availability, reason?`。支持就近展示、更多菜单、禁用并解释原因或隐藏。派发时传选择和版本，业务模块复核可用性 |

[Swift 契约](../../studio/macos/Sources/StudioContracts/MapContracts.swift) 与 [v1 固定样例](../../studio/contracts/offline-map.json) 已落地。`OfflineMap.load()` 提供 `MapSource.snapshot` 与异步 `inspect(_:)`。`selection` 是测试用 Product，浏览初态用 `snapshot.selection(.none)`。`revision` 为整数，节点和边在快照中 ID 唯一，路径用有序的连续边 ID。视口中心编码为 `[x, y]`，比例为有限正数。详情的 `request.selection` 包含项目和版本，每次选择生成新的字符串 `requestId`。回复的整个 `request` 必须等于当前请求，清空时撤销当前请求。

02 通过 `CanvasSurface.view` 承载 `NSView`，用 `update(snapshot:selection:)` 输入只读状态，`perform(_:)` 派发适配、恢复、定位、聚焦选区和缩放。03 通过 `onEvent` 回报选择、视口（含 `userInitiated`）和可选锚点。`ActionDescriptor.Availability.disabled(reason:)` 携带禁用原因。可选的 `ContextMenuCanvas.menuForHit` 把命中意图交给 Shell 创建原生菜单。打开时确定选择，执行时复核 ActionContext。聚焦选区、复制 ID、适配地图在本地执行。离线模拟的业务动作仅显示用途。

## 2. Coordinator 与 Host

**目标契约（PF01、PF05）**：IPC 只适配共享 Runtime，不是 CLI 的必经通道。短命令可在 CLI 进程内完成，长任务由持有会话的 Runtime 管理。CLI 或 Studio 显式连接同一会话时，共用请求去重、任务快照、事件序号、设备租约和取消结果。`explore stop` 对应任务取消，不是终止 Host。用同一固定输入比对 CLI `--json` 与 RPC 的业务结果和错误原因，不强求传输外层相同。

Unix domain socket 承载 JSON-RPC 2.0 控制消息。B01 [v1 样本](../../studio/contracts/ipc-v1.jsonl) 逐行给出请求、成功响应和通知。每行一条 UTF-8 JSON，以 LF 结束，字符串内换行由 JSON 转义。当前单行上限 1 MiB，请求 `id` 为字符串。`host.hello` 协商整数 `protocolVersion: 1` 和字符串数组 `capabilities`，返回请求能力与 Host 支持能力的交集及进程实例 ID。P8 项目窗口需要 `project.open`、`robot`、`map.review`、`map.coverage`、`map.evidence`、`task.replay`、`task.event`。版本不兼容时返回 `-32001`，仍可浏览离线样例。工件传引用，IPC 不传实时画面。

每个连接绑定一个规范化的项目根目录。`project.open` 传绝对 `path` 与 `trusted`，后续请求带 `projectId`。信任前仅可读地图、历史和任务快照。`task.start` 传 `input`（含 `requestKey`、显式 `mode`、`strategy`、具名场景和预算），复用会话时在外层传 `sessionId`。白盒要求当前窗口已信任项目。查询地图和控制任务在外层指定 `mode`，默认为黑盒。首次连接已有任务需 `taskId`，控制同时校验 `runId` 和 `sessionId`。`map.preview` 与 `map.discard` 使用快照的 `contextKey` 和选择的变更 ID，`map.apply` 要求 `previewId` 和显式 `approved: true`。

04 从 `Studio.app/Contents` 定位 `Helpers/node` 与 `Resources/host/dist/main.js`。开发态可使用 `node packages/fliwright-studio-host/dist/main.js --socket "$socket"`。调用方为每次启动分配用户私有目录内的绝对路径，macOS 下不超过 103 字节。Host 监听成功后输出 `Studio Host ready`，业务请求须等握手完成。B01 离线入口不会自动启动 Host。

| 调用 | 返回或通知 | 契约测试 |
| --- | --- | --- |
| `host.hello` | 协议版本、可用能力和 Host 实例 ID | 分段读取、连续消息、未知版本、Host 更换 |
| `project.open` | 项目 ID、窗口信任状态 | 未信任时拒绝设备操作和审核写入，环境检查见 B02 |
| `map.snapshot` | 同一版本的页面、转移、待审项、缺失证据与修订号，Inspector 从本地投影取详情 | 空图、版本过期、跨项目回复 |
| `map.coverage` | 按构建、模式、范围、场景集合与目录快照分组的本地覆盖和测试结果 | 与 CLI 核对 `basis`、分支明细和 `locallyVerified` |
| `map.evidence` | 以 `evidenceId` 查询当前工作树和模式下的观察或 Trace | 白盒来源与黑盒隔离 |
| `task.replay` | 按具名场景回放至 `input.surface`，返回任务快照 | 沿用设备租约、授权、限额和实时复检 |
| `map.refresh` | 通过显式黑盒 VM 观察得到的新增待审数 | 观察不派发动作，刷新后重取地图 |
| `map.changes` / `map.diff` / `map.history` | 分开返回待审变化、定义差异及历史来源 | 仅查询，黑盒无白盒派生信息，旧工作树回复丢弃 |
| `map.preview` | `previewId`、精确选择、依赖、语义和文件 Diff、阻塞原因 | 绑定上下文与项目、Overlay 版本，缺依赖或有冲突禁止应用 |
| `map.apply` / `map.discard` | 授权应用预览或放弃指定待审项的结果 | 旧预览拒写，重复应用幂等，放弃不改项目或证据 |
| `task.start` | `projectId, taskId, runId, state, seq` | 同一项目和 `requestKey` 的同一请求只创建一次任务，不同参数返回冲突 |
| `task.pause` / `task.resume` / `task.cancel` | 受理结果与后续 `task.event` | 按任务能力开启，终态不再派发操作，重复取消不重复清理 |
| `task.snapshot` | 当前状态、最后序号、可恢复能力和证据引用 | 重连或漏事件后重新对齐，不自动重跑上次动作 |

P6 的 [Host 适配器](../../packages/fliwright-studio-host/src/projects/runtime.ts) 每 500 ms 查询当前订阅的 worker，以 `kind: snapshot` 合并通知，终态或断开连接时停止查询。查询中断可发出 `resync`。Swift 收到新序号、丢失通知或重连时读取快照，另有 3 秒周期复查。以下为 v1 事件格式样本。

```json
{
  "jsonrpc": "2.0",
  "method": "task.event",
  "params": {
    "projectId": "demo",
    "taskId": "explore-01",
    "runId": "run-01",
    "seq": 7,
    "state": "running",
    "kind": "observation",
    "artifactRef": "obs-07"
  }
}
```

- 请求 `id` 只匹配一次响应。`taskId` 标识任务，`runId` 区分执行实例。重跑分配新 `runId`。按项目、任务、运行三元组分别递增 `seq`，忽略重复、乱序与过期运行。通知可跳号，按 worker 快照恢复，禁止从通知重放输入。
- 任务从 `preparing` 进入 `running` 或 `waiting`，按能力支持 `paused`、`takeover` 和 `finding-review`。终态为 `completed`、`failed`、`cancelled`。接管或重连后先检查租约和现场。Host 丢失上下文时展示中断，等待明确恢复或重跑。
- JSON-RPC 错误的 `data` 带业务原因、可恢复性和下一步。区分缺少信任、设备占用、场景缺失、路径不完整、版本过期和能力不可用。失败回复不得包含私有设备配置、凭据或 VM URL。

### Living App Map 版本与审核（拟议）

按 [LM01–LM04](../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md) 区分画布投影的 `revision`、工作树地图的 `projectRevision` 与本地 `overlayRevision`。当前上下文还包含工作树、Git 基线和访问模式。相同的画布序号不能授权写入。切换上下文后撤销旧选择和预览，原提案仍在原上下文中。

CLI `map apply --dry-run` 与 RPC `map.preview` 调用同一预览实现。确认请求携带 `previewId` 和明确授权，Runtime 重新读取上下文与内容。`stale-preview` 要求刷新差异，客户端不得自动批准新预览。放弃仅针对选定的待审变更，保留原始证据。

## 3. 设备、观察与任务

| 接口 | 约定与验证 |
| --- | --- |
| 05 → 06、07、08 | 设备分别报告系统、App、Bridge、占用四种状态及能力。每次执行绑定租约和运行实例。关闭预览不释放租约，停止执行后释放。预览与执行可独立失败 |
| 05、07 → 03 | 热区随 `observationId, viewId, frameId` 和截图引用提供逻辑尺寸、变换与可见几何。映射顺序为视图 → 截图纹理 → 画布 → 视口。错帧只能查看列表 |
| 07 → 08 | 只读发现分别返回候选、当前观察和阻塞原因。源码候选仅限获准白盒任务。08 负责队列、授权、预算、复检与尝试，结果回到 07，只有匹配证据产生实际转移 |
| 06、08 → 07 | 每条本地 Trace 带稳定来源和步骤 ID，引用前后观察及结果。重复导入幂等。仅本地确定性验证通过可标为 `locally-verified` |
| 09 → 06 | 用户确认的测试源、Commit、Build 与运行参数创建新的本地任务。远端报告和工件不进入地图接口 |

## 4. 联调顺序

先让 02 和 03 对同一个 Product 执行选中、换选和清除，模拟迟到详情。再由 04 用 Swift 与 TypeScript 双向回放协议样例，检查丢包恢复和取消。最后替换为真实设备与项目数据，验证过期选择、热区或失效租约均不派发设备操作。
