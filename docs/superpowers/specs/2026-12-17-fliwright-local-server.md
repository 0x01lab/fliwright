# Fliwright 本地共享 Server 架构设计

2026-12-17 · 第三版设计稿，待评审。下文定义目标行为。命令、包名、协议和默认值均为提案。配套[迁移与验收计划](../plans/2026-12-17-fliwright-local-server.md)按可独立验证的场景拆分工作。

[RPC v1 契约](2026-12-17-fliwright-local-server-api.md) · [入口迁移矩阵](2026-12-17-fliwright-local-server-migration.md) · [分发与升级](2026-12-17-fliwright-local-server-distribution.md)

三份分项设计分别约束消息字段、客户端切换和安装行为。本文中的时限为设计默认值，原型验证范围以执行计划为准。

**同一执行主机、同一系统用户默认共享一个本地 Server。** CLI、VS Code 和 Studio 经它发现和控制任务。Server 管理谁可以操作哪个项目，独立 Worker 管理一次执行及其资源。关闭窗口仅解除订阅，重启 Server 后可以接回仍存活的 Worker。

在一个工作树中从 VS Code 开始录制，打开 Studio 能看到同一次录制的进度。关闭 VS Code 后，获授权的 CLI 可以按任务 ID 停止录制，两个界面重连后都能看到同一份 Flow。另一个工作树尝试控制同一设备时，得到设备忙的结果，不能读取前一个项目的录制内容。

## 1. 进程和状态归属

```mermaid
flowchart TB
  CLI[CLI] --> SDK[TypeScript Client]
  VS[VS Code] --> SDK
  ST[Studio Swift Runtime] --> API
  SDK --> API
  subgraph Local[用户级 Fliwright Server]
    API[本地 JSON-RPC] --> P[工作树与访问授权]
    P --> T[任务索引与事件订阅]
    P --> D[设备清单与调度]
  end
  T --> W[会话 Worker]
  T --> R[测试或脚本进程]
  T --> Q[项目配置与文件操作进程]
  D --> W
  D --> R
  W --> L[Core 与 Native 租约]
  R --> L
  L --> F[设备与 Flutter Bridge]
```

| 资源 | 权威来源 | 共享范围与生命周期 |
| --- | --- | --- |
| 服务入口和实例 ID | Server 启动器 | 用户及执行环境。各客户端版本共用一个发现入口 |
| 项目身份和访问句柄 | Server | 真实工作树根路径决定项目身份。句柄仅在签发连接内有效 |
| 工具链、配置、场景 | 项目进程 | 按工作树及配置版本解析。运行中的任务固定输入版本 |
| 设备清单 | Server 调用 Devices | 可缓存和订阅。开始执行前重新核对可用性 |
| Driver、录制器、动作队列 | 会话 Worker | 按项目和目标会话隔离。按操作或任务申请实际租约 |
| 设备及端点占用 | Native 和 Core 的租约持有者 | 跨进程互斥。Server 的占用视图可以重建 |
| 任务、控制代次和最后结果 | 执行 Worker 的持久记录 | 同一逻辑任务只有一个执行者。Server 汇总查询并转发事件 |
| 运行证据和工件 | 生成它们的任务 | 存在工作树对应的本机运行目录。发布到项目需单独写入授权 |
| 界面布局、选中项、命令行格式 | 各客户端 | 留在本地。帮助、版本查询和离线样例无需启动服务 |

当前 [CLI 会话](../../../packages/fliwright-cli/src/session/client.ts) 已能独立启动 Worker。[Studio Host](../../../packages/fliwright-studio-host/src/ipc/server.ts) 按连接创建 Runtime 并在断开时清理，[资源操作](../../../packages/fliwright-studio-host/src/projects/resource-actions.ts) 持有本地运行和录制。[VS Code](../../../packages/fliwright-vscode/src/session/FliwrightSession.ts) 独立维护 Driver。将现有 Host 改为常驻进程仍会保留这些分离的状态。

现有 [ConnectionHost](../../../packages/fliwright-cli/src/session/ConnectionHost.ts) 已串行调度会话命令。[会话 Worker](../../../packages/fliwright-cli/src/session/worker.ts) 已有控制文件、进程代次、操作记录和空闲回收。先保留它们，在 Server 侧添加发现、授权、路由和订阅。Worker 可在没有客户端连接时继续工作，进程退出后不能假设内存中的 Driver 或录制器仍可恢复。

## 2. 发现、启动与升级

**本地发现。** 用户私有目录保存服务实例描述和启动锁。Unix 使用权限受限的短路径 Socket，Windows 使用仅当前用户可访问的命名管道。路径由用户和显式运行环境决定，避免工作树、CLI 安装位置或协议主版本各自启动 Server。VS Code Remote 连接工作区执行主机。CI 可以显式选用作业隔离目录，实际设备锁仍按主机上同一资源仲裁。首版仅支持本机传输。

1. 客户端先连接固定入口并握手。失败后竞争排他启动锁，取得锁后重新探测。其余请求等待就绪并有界重试。
2. 启动器必须来自客户端受信任的安装包。Studio 检测本机 Node.js，用兼容版本启动随应用发布的服务程序，CLI 与 VS Code 使用各自安装包附带的入口。发现阶段不加载工作区代码。启动器按分发规则优先恢复与现存 Worker 匹配的构建。
3. 持锁者检查旧实例标识、进程存活及端点。仅确定旧实例已经退出时清理残留。连接超时或 PID 单独匹配不足以判断归属。无法确认时返回 `SERVER_UNAVAILABLE` 并保留现场。
4. 新服务独占绑定，恢复未完成的任务索引，原子发布 `instanceId`、版本和就绪状态。恢复中的会话只允许查询。旧进程退出清理时必须核对实例 ID，避免删除新入口。
5. `server status` 只探测，`start` 可重复调用。`stop` 先停止接收新任务，检查运行、收尾、恢复中任务和保留会话。有占用则恢复服务并返回 `SERVER_BUSY`。无占用则通知客户端断开并退出。普通断线仅在下一次请求或有订阅需恢复时触发重连。

建议 Server 在无连接、任务和保留会话后空闲 5 分钟退出。Worker 当前的 30 分钟闲置回收独立计算。被动观察和后台轮询不应无限延长设备占用。任务超时由 Worker 执行，Server 离线时仍然生效。所有时间参数在首轮测量后调整。

| 兼容边界 | 判定与行为 |
| --- | --- |
| 客户端与 Server | `server.hello` 协商协议主版本交集和能力子集。新增可选字段允许忽略，缺少能力则明确禁用对应操作。无交集返回 `PROTOCOL_MISMATCH`，显示当前版本和可行升级方式 |
| Server 与 Worker | 沿用当前 `generation`、`SESSION_VERSION` 和 `packageVersion` 校验。先支持精确匹配。不能接管的会话标为 `incompatible`，保留占用并提示使用匹配版本完成任务 |
| 项目与工具链 | 每个工作树解析其 SDK、Flutter、Node 和配置。运行前校验支持范围，版本不满足返回 `PROJECT_RUNTIME_MISMATCH`。首版不承诺任意版本组合可并行执行 |

升级只在旧实例无占用并完成退出后切换。Server 崩溃后即使新版本无法接管旧 Worker，也不能绕开租约启动第二份任务。客户端缺能力时不会自行切换到本地 Driver。

## 3. 项目、授权与配置

`project.open` 规范化目录并确认项目根。符号链接别名指向同一身份，不同 Git worktree 分开。`projectId` 便于关联记录，`projectHandle` 是当前连接的访问上下文。一个连接可以同时打开多个工作树，每次操作显式选择句柄。切换窗口不改变其他请求的目录。

| 操作 | 所需权限与限制 |
| --- | --- |
| 浏览静态目录和已有定义 | `readStatic`，不求值项目配置或执行测试发现 |
| 查看会话、日志、截图、录制或订阅事件 | `observe`，检查工作树、模式及任务可见性。只返回授权范围内的元数据和工件 |
| 执行脚本、连接 App、开始任务 | `execute`，按能力补充场景、设备、动作范围、预算等检查 |
| 接管、停止或取消其他客户端启动的任务 | `control`，核对任务范围、运行 ID 和控制代次 |
| 读取源码或向外部模型发送内容 | 白盒授权与外发授权分别验证，沿用任务输入中的明确选择 |
| 写入资源或应用地图变更 | `write` 加当前 revision 或已确认的 previewId。内容变化需重新预览 |

客户端负责呈现确认，Server 依据连接请求、项目策略和明确选择授予最小权限。协商到方法不代表有权调用。只靠客户端名称或 `trusted: true` 不能识别另一客户端的授权。用户级 IPC 的信任边界是同一操作系统账号，无法抵御该账号下任意恶意进程。需隔离不受信任代码时使用独立账号或隔离执行环境。

断线撤销句柄和订阅。已提交的后台任务保留启动时批准的范围和期限，不能扩权。显式撤销项目执行权限时阻止新动作，通知 Worker 停止受影响的任务并等待确认。未确认的撤销显示待处理，已离线的 Worker 依靠原授权期限停止。重连需重新打开项目，重新验证读取和控制权限。

项目进程按请求接收明确的工作目录和必要环境。全局进程不改变 `process.cwd()` 或覆盖全局环境，不继承首个项目的 VM 地址、模型配置或会话选择。配置、分支或依赖变化后重新核对 revision，旧预览失效。敏感配置只传给需要它的执行进程。日志、发现文件和错误响应排除完整 VM 地址、私密环境和源码内容。

## 4. 协议与跨端操作

外部协议采用 UTF-8 换行分帧的 JSON-RPC 2.0。连接支持多个并发请求，按字符串 `id` 关联响应，通知省略 `id`。首版建议单帧上限 4 MiB，按字节计。限制排队字节数，慢消费者先合并进度，再发 `resync` 或断开。禁止阻塞执行 Worker。现有 Worker 的单次请求连接由 Server 内部适配。

| 拟议 RPC | 输入和结果 |
| --- | --- |
| `server.hello` / `server.status` | 版本范围、客户端能力 → 实例 ID、所选协议、可用能力及健康状态 |
| `project.open` / `project.close` | 根目录和请求权限 → 项目 ID、连接句柄、实际权限、配置版本。关闭只释放该句柄 |
| `devices.list` / `session.list` / `session.open` | 返回允许查看的设备和会话。按明确目标打开，匹配多个会话时要求选择 |
| `task.start` / `task.list` / `task.snapshot` | 由 `kind` 选择输入结构。返回任务、执行 ID、状态、序号、控制代次和允许操作 |
| `task.subscribe` / `task.unsubscribe` | 按任务和游标订阅。返回订阅 ID 和起始快照，通过 `task.event` 通知后续变化 |
| `task.claim` / `task.pause` / `task.resume` / `task.cancel` | 显式接管或控制。返回 Worker 确认后的状态，取消受理与取消完成分开 |
| `recording.finish` / `artifact.read` | 停止并生成 Flow。按受权工件 ID 分块读取，禁止任意路径读取 |
| `resources.list` / `map.preview` / `map.apply` | 复用已有领域语义。保留资源 revision、预览确认和拒绝原因 |

以下为同一任务的独立请求示例。例中 ID 为缩写，省略握手和授权响应。原控制端显式释放后代次升为 2。CLI 取得自己的句柄后，从快照读取当前代次，接管成功后再提交停止请求。

```json
{"jsonrpc":"2.0","id":"v1","method":"task.start","params":{"projectHandle":"vs-h","sessionId":"s1","kind":"recording","requestKey":"capture-17","input":{"captureScreenshots":true}}}
{"jsonrpc":"2.0","id":"v1","result":{"taskId":"t1","runId":"r1","state":"running","seq":1,"controlEpoch":1,"allowedActions":["recording.finish","task.cancel"]}}
{"jsonrpc":"2.0","id":"c1","method":"task.claim","params":{"projectHandle":"cli-h","taskId":"t1","runId":"r1","expectedEpoch":2,"operationId":"take-17"}}
{"jsonrpc":"2.0","id":"c1","result":{"controlEpoch":3,"state":"running","seq":7}}
{"jsonrpc":"2.0","id":"c2","method":"recording.finish","params":{"projectHandle":"cli-h","taskId":"t1","runId":"r1","expectedEpoch":3,"operationId":"finish-17"}}
{"jsonrpc":"2.0","id":"c2","result":{"taskId":"t1","runId":"r1","state":"completed","seq":9,"controlEpoch":3,"allowedActions":[],"artifactRef":"flow-17"}}
```

**控制权。** Worker 按任务串行检查和更新控制者。观察者可并行订阅。原控制连接仍在线时，常规接管返回 `CONTROL_BUSY`，由原端释放或经明确授权转移。断线后允许获授权客户端认领。每次转移先持久化递增的 `controlEpoch`，旧请求返回 `STALE_CONTROL`。Server 重启后先与 Worker 建立新控制通道，拒绝旧实例的写请求，再开放认领。短命 CLI 命令可以在一次连接内完成认领和操作。

**幂等与恢复。** `id` 只关联传输。以工作树、访问模式、任务种类和 `requestKey` 定位提交记录，核对规范化业务输入摘要，排除连接句柄等易变字段。相同键、相同输入返回原任务，不同输入返回 `REQUEST_CONFLICT`。控制操作按任务、运行 ID 和 `operationId` 去重，同样校验输入。先检查当前授权，再查询已完成的操作回执，只有新操作才检查控制代次并推进状态。旧回执不能授予当前控制权。

Server 先排他登记任务和目标 Worker，再发送启动请求。Worker 在副作用前持久化操作意图，完成后写入结果。响应丢失时按原键查询。已登记但无法确认执行结果时返回 `OUTCOME_UNKNOWN`，禁止自动补发点击、写入或录制停止。幂等记录至少覆盖任务与回执保留期，清理后旧键不能承诺去重，客户端不得自动重试过期请求。

**事件。** `seq` 仅在同一 `taskId` 和 `runId` 内递增。先注册订阅并暂存增量，再返回序号 N 的快照，之后仅发送大于 N 的事件。重复或旧序号忽略，跳号、实例变化或收到 `resync` 就重新订阅并取快照。第一阶段 Server 为每个活跃任务共享一次 Worker 轮询，按快照通知。后续可改为 Worker 主动推送。首版不要求持久化所有进度事件。

## 5. 设备争用和故障恢复

[端点租约](../../../packages/fliwright-core/src/EndpointLease.ts) 保护规范化后的 VM 端点。它单独无法证明两个端点属于同一台物理设备。需要原生操作或托管启动时，先按稳定设备 ID 取得设备租约，再为已确认的 VM 端点申请端点租约，逆序释放。已有执行者持有的租约由该执行者复用，Server 不重复加锁。仅提供 VM 地址时声明端点范围，无法确定设备归属的操作不得声称获得设备级独占。

同一会话中的写操作串行。录制和探索占用期间只允许任务明确支持的操作，默认拒绝冲突写入并返回 `RESOURCE_BUSY`。其他项目看不到占用者的路径、日志或任务详情。不同设备独立执行。需要加载测试项目的进程直接使用已有 Runner 和 Core，不在已持有租约时递归调用面向用户的 CLI。

```mermaid
sequenceDiagram
    participant V as VS Code
    participant S as Server
    participant W as 录制 Worker
    participant C as CLI
    V->>S: 开始录制
    S->>W: 登记任务并申请端点租约
    W-->>S: 记录 running 和运行 ID
    S-->>V: 返回任务 ID
    V--xS: 窗口关闭
    Note over S,W: Server 意外退出，Worker 继续录制
    C->>S: 发现并启动新实例，重新打开项目
    S->>W: 核对代次、版本、租约和快照
    C->>S: 认领任务并提交 finish
    S->>W: 校验控制代次和操作 ID
    W->>W: 停止、发布 Flow、记录回执并释放占用
    W-->>S: 返回已持久化的回执
    S-->>C: 返回同一工件引用
```

| 情况 | 预期处理 |
| --- | --- |
| 客户端关闭或网络通道丢失 | 释放订阅和连接控制权。后台任务持续到完成或预算耗尽。前台 CLI 收到中断时显式请求取消，断线本身不等于取消 |
| Server 重启，Worker 存活 | 读取用户私有任务索引，核对工作树、会话、版本、进程代次和租约，再从 Worker 重建快照。重新连接期间拒绝新的冲突任务 |
| Worker 暂时不可达 | 显示 `recovering`，只允许查询。超时后提示检查，不能仅按心跳判定死亡或强拆租约 |
| Worker 已退出 | 已持久化终态优先，否则标记 `lost`。保留部分证据并标示不完整，核实租约恢复状态。需要重跑时提交新任务 |
| 两端同时停止录制 | 只有当前控制者可以首次停止。按任务和运行 ID 固定工件位置，临时文件写完再原子发布。后续获权查询返回同一引用 |
| Flow 已发布但回执未落盘 | 校验随工件发布的任务标识和内容摘要，能确认则补齐回执。无法确认时保留现场并返回 `OUTCOME_UNKNOWN` |
| 取消与自然完成竞争 | Worker 以已持久化的终态为准。`stopping` 期间仍视为占用，清理失败单独报出，禁止提前分配 |
| 配置或工作树改变 | 旧任务保留输入版本，新操作重新解析。发现目录已替换时撤销旧句柄，拒绝旧预览和迟到写入 |

工件发布以一次同文件系统目录重命名为提交点。Worker 将 Flow 与含 `taskId`、`runId`、`operationId` 和摘要的清单写入独立临时目录，完成校验后原子发布，目标已存在时只核验。恢复时若清单匹配且校验通过，补写回执并单独检查资源释放状态。缺少完整清单时不再调用录制器停止接口。

正常 `recording.finish` 生成完整 Flow，`task.cancel` 停止并保留部分证据。录制必须有时长和存储上限，达到上限时由 Worker 停止，报告截断原因和可用证据。首轮采用现有项目运行目录、原子文件和可重建索引，按任务单写者约束管理。清理缓存不能删除活跃记录、待审变更、未确认结果或尚在保留期内的回执。

## 6. 包边界与实施顺序

| 目标模块 | 职责和依赖方向 |
| --- | --- |
| `@fliwright/protocol` | 版本化消息、错误、能力和固定样例。保持与进程、CLI、编辑器和 Driver 解耦 |
| `@fliwright/client` | 依赖 Protocol。负责发现、握手、请求关联、订阅及重连。调用方提供受信任启动入口 |
| `@fliwright/server` | 依赖 Protocol，组织项目、会话、任务和执行适配。管理程序与 Worker 程序分别启动。运行能力按所有权调用现有 Core、Devices、Native、TDD 和测试集成 |
| CLI、VS Code | 经 Client 发起业务请求。安装包带有可启动的 Server。CLI 保留参数、输出、进度、信号和退出码映射 |
| Studio | Swift Runtime 按同一组协议样例实现连接。迁移完毕后移除工作区窗口独占 Host 的启动与清理路径 |

先将可执行命令与 CLI 参数注册、进程退出和渲染分开，消除 Worker 反向依赖 CLI 的需要。首个场景可复用已有 CLI 包内的 Worker 入口和协议，在迁移计划中规定移出时点。每项能力切换后只留一条客户端执行路径。独立 Vitest 脚本仍可直接使用 Core。Cloud 队列、远程调度与宿主机 Worker 的职责保持在原有模块。
