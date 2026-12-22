# Fliwright 本地 RPC v1 设计契约

2026-12-17 · [架构](2026-12-17-fliwright-local-server.md) · [入口矩阵](2026-12-17-fliwright-local-server-migration.md) · [分发与升级](2026-12-17-fliwright-local-server-distribution.md)

本文定义目标协议。原型只实现其中一部分。下文方法表规定外层结构、必需的业务结果、权限和执行位置。领域负载沿用对应命令的数据模型。发布时由 Protocol 包提供版本化 JSON Schema、正反例和 Swift 解码样例。当前 CLI 的通用输出信封不足以充当这些结果的类型定义。

**传输。** 本机双向字节流，UTF-8 JSON-RPC 2.0，LF 结束每帧。单帧最多 4 MiB，不含 LF。只消费完整帧，丢弃断开时的残帧。请求 id 为连接内未完成请求中唯一的非空字符串，响应按 id 匹配，允许乱序。params 总是对象，拒绝未知输入字段。客户端忽略新增可选输出字段。禁止批量请求和无 id 的写入。通知仅由服务发出。每连接最多 64 个未完成请求和 8 MiB 待发数据。超限先合并通知并要求重同步，仍无法发送时断开。断线不代表取消。

**记法。** 表中未标类型的 ID、路径、版本、名称、枚举、摘要和游标均为非空字符串，数值在 JSON 安全整数范围内，时间为 UTC RFC 3339，`?` 表示可省略，`[]` 表示数组。`P` 代表 projectHandle，`S` 代表 sessionId，`T` 代表 taskId 和 runId，`O` 代表调用方生成的 operationId，`C` 代表 T、O 和 expectedEpoch。`Page` 输入为 cursor?、limit?（默认 50，最大 200），输出为 items[]、nextCursor?。游标绑定查询条件、权限和快照版本，过期重新取首页。`Ack` 为 {accepted:boolean,operationId}，只确认受理。

**授权。** G 为当前系统用户的服务管理操作。R 为 readStatic，V 为 observe，E 为 execute，C 权限为 control，W 为 write，B 为白盒源码读取，X 为外发。表格权限列的字母同时满足。每次调用和事件投递均校验句柄。静态读取不得触发导入项目代码。加载项目配置追加 E，读取受限源码追加 B，外发按具体字段、目的地和预算追加 X，写入项目或导出文件追加 W。任务授权冻结于提交时。禁止把客户端请求的权限当成实际授权。

| 服务与工作树 | 参数 | 成功结果 | 权限与约束 |
| --- | --- | --- | --- |
| `server.hello` | client、clientVersion、protocolVersions:int[]、capabilities[] | instanceId、serverVersion、protocolVersion:int、capabilities[]、workerVersion、maxFrameBytes:int | 首帧，选择最高共同主版本和能力交集。空能力列表只探测 |
| `server.status` | 无 | instanceId、serverVersion、state、activeCount:int、retainedCount:int、pendingVersion? | G，仅汇总，不返回项目路径 |
| `server.stop` | instanceId、O | Ack | G，核对实例并排空，忙时拒绝。收到回复后等待退出再断言已停 |
| `project.open` | path、requestedPermissions[]、mode、grantId? | P、projectId、permissions[]、revision、expiresAt | 仅绝对根目录。默认 R，mode 为 blackbox 或 whitebox |
| `project.authorize` | P、permissions[]、purpose、expiresAt、O | challengeId、expiresAt | 发起一次性授权，未批准前维持原权限 |
| `project.confirm` | P、challengeId、approved:boolean、O | permissions[]、expiresAt、grantId? | 由本机交互确认流程提交，校验请求方、目录身份、作用和期限 |
| `project.revoke` | P、grantId、O | pendingTaskIds[] | 撤销本端授权，全项目撤销需项目管理确认 |
| `project.close` | P | closed:boolean | 释放本端引用和控制权，幂等 |
| `simulators.list` | 无 | `DeviceInventory`，含 `scannedAt`、`devices[]`、`diagnostics[]` | G，只读。仅返回 iOS 模拟器和 Android 模拟器，不打开项目或应用会话 |
| `devices.list` | P、Page、refresh?:boolean | Page of Device | V，缓存时间随结果返回 |
| `session.discover` | P、deviceId?、candidates[] | candidates[{id,label,deviceId?,expiresAt}] | E，地址仅在本机短期保存，禁止通过列表返回原始地址 |
| `session.open` | P、O、target、options? | Session | E，target 在 deviceId、candidateId、vmUrl 中选一。options 参照 session.open 的启动选项 |
| `session.list` / `session.status` | P、Page 或 P、S | Page of Session 或 Session | V，限当前工作树 |
| `session.detach` | P、S | detached:boolean | V，只去除本连接引用 |
| `session.reconnect` / `session.close` | P、S、O、close 可选 keepAppAlive:boolean | Session 或 closed:boolean | EC，活动任务须先收尾，拒绝覆盖其他会话 |
| `operation.get` | P、operationId、S? | operationId、state、result?、error? | V，按原操作权限过滤正文 |
| `operation.cancel` | P、S、O、targetOperationId | Ack | EC，区分取消请求与被取消操作 |

`Device` 至少包含 deviceId、platform、name、availability、observedAt。`Session` 包含 sessionId、projectId、generation、state、deviceId?、leaseScope、activeTaskIds[]。state 取 opening、ready、busy、recovering、incompatible、closed 或 lost。leaseScope 取 device、endpoint、none。设备名只用于显示。Session 重连更换 generation 时清空旧定位引用。

同账号进程属于同一操作系统信任域。交互授权由客户端原生工作区确认或 CLI 显式选项触发，服务按项目策略取交集。无界面执行需预置限期范围授权，缺权限返回 `TRUST_REQUIRED`。服务记录 grantId 与工作树身份、签发连接、期限、模式及授权范围，普通句柄不能跨连接重用。预置授权只允许绑定符合策略的新连接。撤销使旧挑战失效。重新连接或更换实例都须重新 open。

| 任务和事件 | 参数 | 成功结果 | 权限与约束 |
| --- | --- | --- | --- |
| `task.start` | P、kind、requestKey、input、S? | Task | E，具体 kind 见下表，初始控制权只在有 C 时授予 |
| `task.list` | P、Page、S?、kind?、state? | Page of Task | V，按创建时间和任务 ID 稳定排序 |
| `task.snapshot` | P、taskId、runId? | Task | V，指定运行不匹配时拒绝 |
| `task.subscribe` | P、T、afterSeq?:int | subscriptionId、snapshot:Task | V，注册和快照之间的变化缓冲后发送 |
| `task.unsubscribe` | P、subscriptionId | removed:boolean | V，重复操作返回 false |
| `task.claim` / `task.release` | P、C、claim 可带 transferId | controlEpoch:int、state、seq:int | C，串行比较代次后转移或释放 |
| `task.transfer` | P、C、targetHandle | transferId、expiresAt | C，原控制者指定接收端的临时句柄，令牌一次消费 |
| `task.pause` / `task.resume` / `task.cancel` | P、C | Task | C，按 allowedActions 限制，取消可返回 stopping |
| `recording.finish` | P、C | Task，完成后带 artifactRef | C，仅当前录制任务，重复停止读取原回执 |
| `artifact.read` | P、artifactRef、offset:int、length:int | base64、offset:int、totalBytes:int、sha256、eof:boolean | V，按字节偏移，1 至 1048576 字节，核对发布摘要 |
| `project.subscribe` / `project.unsubscribe` | P、topics[] 或 P、subscriptionId | subscriptionId、seq:int 或 removed:boolean | V，按主题重新鉴权，仅发送失效提示 |

`Task` 的公共字段为 taskId、runId、state、seq:int、controlEpoch:int、allowedActions[]。详情另含 kind、sessionId?、progress?、artifactRef?、result?、error?、cleanup?。控制者身份存在 Worker，服务将允许的操作按当前连接裁剪。`seq`、`controlEpoch` 为非负整数。普通暂停仅改变状态和序号。控制转移、释放和旧连接作废都推进代次。客户端可主动分享由 `project.open` 返回的本端句柄作为 transfer 的收件标识，句柄本身不能用于其他连接的项目访问。转移批准在原代次变更或 60 秒后失效。无转移令牌时只能认领空闲任务。

- preparing → running → completed 或 failed。running 可以进入 waiting、paused、takeover、finding-review 后回到 running。仅支持暂停的任务公布 pause。取消由可取消状态进入 stopping，再进入 cancelled 或已先提交的终态。终态不可逆。释放失败用 cleanup 标示，任务完成不代表设备可重新分配。
- recovering 与 incompatible 是服务的恢复视图，保留最后持久快照和原状态，allowedActions 为空。确认执行进程消失且没有终态时记 lost。重新执行必须用新键。
- `task.event` 通知含 subscriptionId、T、seq、state、kind、artifactRef?。kind 取 snapshot、progress、terminal、resync。先发订阅结果，再发大于快照序号的事件。跳号或 resync 时重取快照，终态读一次完整结果。`project.event` 含 subscriptionId、seq、topic、revision，主题为 devices、sessions、resources、map、mocks、state。客户端重新读取授权数据。`server.draining` 含 instanceId 和 reason，客户端停止新提交。重启后所有订阅重新建立。

**领域能力。** 下表定义完整分派范围。`I` 表示对应 [CLI 注册表](../../../packages/fliwright-cli/src/CommandRegistry.ts) 的严格 input，逐个使用 `createRegistry().schema(path).input`。同名 RPC 传 `{projectHandle,input,sessionId?,operationId?}`，已有 sessionId 时不能再给输入传 vmUrl 或 deviceId。访问模式来自句柄，输入中的 mode 必须一致，trustProject 不扩权。结果保留领域 data 字段，去掉 CLI 的打印信封。纯查询允许并发读取同一快照，涉及 App 的调用经会话队列串行处理。标记“写”的操作必须带 O，按目标资源或会话串行。命令产生的文件返回工件引用，用户指定的导出路径须经过授权。客户端可按矩阵转换到原输出格式。

| 同名方法 | 输入与结果中的主要数据 | 权限和并发 |
| --- | --- | --- |
| `doctor`、`native.doctor`、`native.recovery.inspect`、`native.recovery.verify` | I → 工具检查、恢复记录或设备核验项目和结论 | V，实际设备探测追加 E |
| `app.status`、`app.snapshot`、`app.find`、`app.observe`、`app.source-map` | I → 连接版本、视图快照、定位引用、候选或来源 | E，会话读取，源码追加 B |
| `app.diagnostics`、`app.reload`、`app.screenshot`、`app.debug-snapshot`、`app.interact` | I → 诊断事件、重载结果、图片引用、调试快照或动作结果 | E，写，引用绑定 session generation |
| `scenario.list`、`scenario.resolve`、`scenario.apply`、`scenario.reset` | I → 具名场景、合并层或执行状态 | E，后两项写，沿用场景权限 |
| `mock.list`、`mock.status`、`mock.calls` | I → 规则、活动路由或调用记录 | V，App 读取追加 E |
| `mock.apply`、`mock.clear-calls`、`mock.reset` | I → 更新后的路由或清理结果 | E，写，发 mocks 失效通知 |
| `catalog` | I → suites、scenarios、mocks、版本 | E，只收集，隔离导入 |
| `tdd.status`、`tdd.focus`、`tdd.reconnect`、`tdd.sync`、`tdd.scenario`、`tdd.stop` | I → TDD 状态、聚焦用例及同步结果 | status 为 V，其余 EC，写 |
| `artifacts.show`、`artifacts.failures`、`artifacts.timeline` | I → 运行详情、失败用例或时间线 | V，按运行过滤 |
| `map.status`、`map.coverage`、`map.evidence`、`map.summary`、`map.surfaces`、`map.changes`、`map.path`、`map.history`、`map.diff`、`map.plan` | I → 对应地图投影、依据和证据引用 | V，白盒追加 B |
| `map.discard`、`map.apply` | I 并附 contextKey 或已确认 previewId → 处理结果 | W，写，重读版本并验证预览 |
| `explore.notebook.status`、`explore.notebook.graph`、`explore.notebook.path`、`explore.handoff` | I → 笔记状态、图、路径或审阅材料 | V，handoff 追加 EB |
| `explore.notebook.init`、`explore.notebook.resource`、`explore.notebook.link`、`explore.notebook.visit`、`explore.notebook.block`、`explore.notebook.report` | I → 更新后的本地证据或报告引用 | E，写，按工作树排序 |
| `flow.list`、`flow.get`、`flow.validate`、`flow.agent-spec` | I → Flow 清单、文档、校验项或规格 | V，输出文件追加 W 和 O |
| `flow.bind-figma`、`flow.review-plan`、`flow.review-bundle` | I → 绑定 revision 或审阅工件 | EW，写 |

**任务种类。** 对应命令名的 kind 使用 I 作为 input，完成后 Task.result 返回相应领域结果。新 kind 对应的输入在表内列出。所有种类要求 E，附加权限沿用上述规则。策略、执行目标和预算在开始前固定。输入中的设备选择与外层 S 互斥，禁止直接传任意命令字符串指定执行器。

| kind | 输入、结果和占用范围 |
| --- | --- |
| `explore`、`replay` | 分别使用 explore.start、explore.replay 输入，requestKey 移至外层。结果含 Robot 步数、尝试和证据。独占目标，支持暂停和恢复 |
| `recording`、`recording.verify` | 前者使用 record 输入并接受 captureScreenshots:boolean，选用 S 时省略 vmUrl。后者输入为 recordingId、revision 和验证选项。返回 Flow 引用或断言结果，独占目标 |
| `run`、`script`、`tdd.start`、`tdd.cycle` | 独立测试、脚本或 TDD 进程，返回运行 ID、结果和报告引用。启动 TDD 完成后保留会话 |
| `mock.start`、`native.prepare`、`native.snapshot`、`native.recovery.restore` | 本地监听器按绑定地址和端口互斥，原生任务按构建缓存或设备互斥。返回监听状态、准备信息、截图或恢复档案 |
| `artifacts.export`、`artifacts.report`、`artifacts.diagnose`、`init`、`generate-test` | 按输出位置互斥，返回文件、诊断或初始化结果。安装依赖需单独确认 |
| `app.discover`、`discover.index`、`map.impact`、`map.refresh`、`map.rebuild` | 返回观察证据、索引、影响范围或地图变化。观察任务占用目标，更新按工作树串行 |
| `explore.check-agent`、`explore.plan`、`explore.path`、`explore.delegate`、`explore.review` | 返回检查、计划、路径或审阅结果。使用模型时核对 X，访问设备时独占目标 |
| `flow.clean`、`flow.generate-test`、`flow.review-capture-figma`、`flow.review-report`、`flow.review-capture-runtime`、`flow.review-run` | 结果为新版本、测试或审阅工件。按输出位置串行，实时捕获独占目标 |
| `proposal` | path、revision、instruction、shareSource、generate?、kind? → proposalId、baseRevision、diffRef。要求 BX，批准前只保存提案 |

**新增领域方法。** 均有 P，表中按需追加 S 与 O。`File` 为 path、revision，path 使用项目相对路径，拒绝越界和符号链接逃逸。`revision` 为内容版本，创建时传约定值 absent。写入前重新读取并比较，成功后返回新版本及对应主题通知。

| 方法 | 附加参数 → 成功结果 | 权限 |
| --- | --- | --- |
| `resources.list`、`resources.read` | kind?、Page → Page of File 和 kind，或 path → File、kind、source | R，受限源码追加 B |
| `resources.write` | O、File、source → File | W，按文件互斥 |
| `tests.catalog` | pattern → files[{path,cases[]}]，用例保留 caseId、titlePath、duplicateIndex、platform? | E，隔离进程 |
| `recording.get`、`recording.update` | recordingId → revision、frames、flowRef，更新另带 O、revision、patch → 新 revision、flowRef | V 或 W，patch 限帧选择、检查点、Flow 和验证证据 |
| `map.snapshot`、`map.preview` | 无 → contextKey、地图投影，或 contextKey、selection[]、confirmRetirement? → previewId、changes[] | V，预览不批准 |
| `proposal.approve`、`proposal.discard` | O、proposalId、baseRevision，批准还需 approved 为 true → status、revision? | W，消费一次 |
| `mock.defaults`、`mock.remove` | S、O、File、ruleName? → activeRoutes[] | E，移除前核对当前规则 |
| `ws.apply`、`ws.clear`、`ws.push`、`ws.clearCalls` | S、O，应用附 File，推送附 File、index → applied、deliveredSessions? | E，串行 |
| `ws.calls` | S、Page → Page of Call，含 direction、connection、channel | E，按权限裁剪 |
| `form.analyze`、`form.fill` | S、File?、dataIndex?，填充附 O → fields[] 或 filled、skipped、errors[] | E，填充串行 |
| `state.list`、`state.read`、`state.override` | S，读取附 providerId，修改再附 O、revision、value → providers[] 或 value、revision | E，沿用插件可覆盖范围，禁止覆盖认证状态 |
| `state.watch`、`state.unwatch` | S、providerId → watchId，或 S、watchId → removed:boolean | E，状态变化通过 project.event 提示重读，断线退订 |
| `tdd.takeOver` | S、O、generation → Session | EC，检查 TDD 运行所有权 |

**错误、竞争和重试。** JSON-RPC 的 -32700、-32600、-32601、-32602 依次代表解析、信封、方法、参数错误。业务错误统一用 -32000，error.data 包含 reason、retryable:boolean、operationId?、taskId?、currentRevision?、supportedVersions?。CLI 对已有领域错误保留原 code 和退出码。新增错误按下表映射，禁止依据 message 分支。

| reason | 客户端行为 | 新增退出码 |
| --- | --- | --- |
| INVALID_INPUT、FRAME_TOO_LARGE | 修正参数或读取工件分块 | 2 |
| SERVER_UNAVAILABLE、SERVER_START_BUSY、SERVER_DISCONNECTED | 有界重连，仅自动重试只读查询 | 3 |
| PROTOCOL_MISMATCH、CAPABILITY_MISSING、PROJECT_RUNTIME_MISMATCH、SESSION_VERSION_MISMATCH | 选择兼容版本并重新握手 | 4 |
| TRUST_REQUIRED、ACCESS_DENIED、INVALID_PROJECT_HANDLE、PROJECT_CHANGED、TASK_UNAVAILABLE | 重新打开并按需授权，隐藏其他项目详情 | 4 |
| SERVER_BUSY、RESOURCE_BUSY、CONTROL_BUSY、STALE_CONTROL、RUN_MISMATCH、INVALID_STATE | 刷新状态，必要时重新认领 | 4 |
| REQUEST_CONFLICT、STALE_REVISION、STALE_PREVIEW | 比对原始输入或重新预览，禁止自动批准 | 4 |
| OUTCOME_UNKNOWN、OPERATION_EXPIRED | 查回执与证据，禁止自动重放 | 4 |

同一工作树、模式、kind、requestKey 的规范化输入摘要相同则返回同一任务。控制回执由工作树、T、O 定位，其余写入以工作树、方法、资源、O 定位。先验权限，再核对回执和摘要，最后验证状态与代次。并发同键共用一个执行者。至少保留至终态后 24 小时且不早于任务保留期结束，过期后不能假设旧键仍能去重。CLI 对前台任务等待终态并恢复原输出，用户中断显式请求取消。协议超时只中止等待。跨端提交、认领和完成示例见[架构第 4 节](2026-12-17-fliwright-local-server.md)。
