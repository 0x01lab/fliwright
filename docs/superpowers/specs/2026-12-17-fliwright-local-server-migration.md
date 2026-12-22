# 共享 Server 迁移矩阵

2026-12-17 · [设计](2026-12-17-fliwright-local-server.md) · [RPC 契约](2026-12-17-fliwright-local-server-api.md) · [执行计划](../plans/2026-12-17-fliwright-local-server.md)

本表按入口计数。来源为 [CLI 注册表](../../../packages/fliwright-cli/src/index.ts)、[VS Code 清单](../../../packages/fliwright-vscode/package.json)、[项目分派](../../../packages/fliwright-studio-host/src/projects/runtime.ts)、[资源动作](../../../packages/fliwright-studio-host/src/projects/resource-actions.ts)和 [Agent](../../../packages/fliwright-studio-host/src/projects/resource-agent.ts)。VS Code 省略 fliwright. 前缀。same 表示 RPC 使用原名，local 保留客户端操作，split 见子表。task.start 的 kind 在验收列指定。新方法的阶段以首次消费方为准。

| 批次 | 旧路径和新归属 | 删除条件 |
| --- | --- | --- |
| L | 保留视图、编辑器、帮助和离线浏览 | 无运行时依赖，离线可用 |
| P0 | Swift HostConnection、CLI 和扩展分别改接同一发现协议 | 干净安装、并发启动、版本不匹配和异常退出通过后切换启动器 |
| P1 | CLI Session、Studio Robot 转发、扩展 FliwrightSession → 会话 Worker | 同一 Worker 跨端接管、重启、停止与释放均通过。扩展新增 Explore 观察和控制能力，现有清单未声明这些按钮 |
| P2 | RecorderService、Host 录制分支、CLI record → 录制 Worker | 关窗与重复停止都只发布一份 Flow，验证后删除各端录制对象 |
| P3a | 设备探测、Native、截图和交互 → 设备调度与会话 Worker | 比对同目标争用、不同设备并行和日志脱敏 |
| P3b | Mock、表单、状态和资源索引 → 会话 Worker 或项目进程 | 多端变化同步、版本冲突与退订通过后删除对应直连 |
| P3c | 客户端测试、脚本、TDD、报告 → 独立执行进程 | 断线、取消、退出码、用例选择和子进程回收通过后删除客户端启动逻辑 |
| P3d | 地图、Flow、Agent、生成 → 项目进程或后台任务 | 审批、工件、拒绝原因对齐后删除最后的窗口 Host 和打包依赖 |

切换单位是同一能力的全部入口。每行在切换前用固定输入比较结果，写操作在独立夹具运行，避免向同一设备双发。切换后缺少能力直接报告，禁止自动回退直连。阶段交叠期间仅未迁移的能力继续走原入口。Cloud 调度和独立 Vitest 编程接口维持现有职责。

## CLI（107）

| 批次 | 当前入口 | 目标方法或任务 | 迁移验收 |
| --- | --- | --- | --- |
| P0 | `schema` | `local` | 本地输出随包的注册表，运行时可用性以握手为准 |
| P1 | `session.list`、`session.open`、`session.reconnect`、`session.close` | `same` | 对照目标选择、重连、保留 App 和重复关闭 |
| P1 | `session.status` | `session.status`、`operation.get` | 按 operationId 查回执，缺省返回会话状态 |
| P1 | `session.cancel` | `operation.cancel` | 中止指定操作，等待释放 |
| P1 | `explore.start`、`explore.replay` | `task.start` | kind 分别为 explore、replay，同键同输入复用 |
| P1 | `explore.status` | `task.snapshot` | 相同任务、步数、证据和状态 |
| P1 | `explore.pause`、`explore.resume` | `task.claim`、`task.pause`、`task.resume` | 旧控制者无法继续写入 |
| P1 | `explore.stop` | `task.claim`、`task.cancel` | 仅取消指定运行 |
| P2 | `record` | `task.start`、`recording.finish` | kind 为 recording，保留时长、生成与验证选项 |
| P3a | `devices.list` | `same` | 设备 ID、可用性和占用 |
| P3a | `doctor`、`native.doctor`、`native.recovery.inspect`、`native.recovery.verify` | `same` | 对照工具诊断、恢复记录和设备检查 |
| P3a | `native.prepare`、`native.snapshot`、`native.recovery.restore` | `task.start` | kind 同命令名，核对设备锁、缓存及恢复归档 |
| P3a | `app.status`、`app.observe`、`app.snapshot`、`app.find`、`app.source-map`、`app.diagnostics`、`app.reload`、`app.screenshot`、`app.debug-snapshot`、`app.interact` | `same` | 引用作用域、截图内容、交互和重载次数 |
| P3b | `scenario.list`、`scenario.resolve`、`scenario.apply`、`scenario.reset` | `same` | 保留命名组合、应用顺序和复位语义 |
| P3b | `mock.list`、`mock.status`、`mock.calls`、`mock.apply`、`mock.clear-calls`、`mock.reset` | `same` | 区分清空记录和清空路由，向目标复核 |
| P3b | `mock.start` | `task.start` | kind 为 mock.start，终止后监听端口释放 |
| P3c | `catalog` | `same` | 套件、场景、用例标识及平台一致 |
| P3c | `run`、`script` | `task.start` | kind 同命令名，保留单用例、项目进程、信号和报告 |
| P3c | `tdd.start`、`tdd.cycle` | `task.start` | kind 同命令名，保留持久运行时 |
| P3c | `tdd.status`、`tdd.focus`、`tdd.reconnect`、`tdd.sync`、`tdd.scenario`、`tdd.stop` | `same` | 检查聚焦、同步、场景与回收 |
| P3c | `artifacts.show`、`artifacts.failures`、`artifacts.timeline` | `same` | 核对运行与重试记录 |
| P3c | `artifacts.export`、`artifacts.report`、`artifacts.diagnose` | `task.start` | kind 同命令名，核对导出、报告和可选 AI 授权 |
| P3d | `init`、`generate-test` | `task.start` | kind 同命令名，限定输出路径及安装权限 |
| P3d | `discover.index`、`map.impact`、`map.refresh`、`map.rebuild` | `task.start` | kind 同命令名，核对工作树与构建分区 |
| P3d | `app.discover` | `task.start` | kind 为 app.discover，记录证据及访问模式 |
| P3d | `map.status`、`map.coverage`、`map.evidence`、`map.summary`、`map.surfaces`、`map.changes`、`map.path`、`map.history`、`map.diff`、`map.plan`、`map.discard` | `same` | 覆盖率基准、历史和待审范围 |
| P3d | `map.apply` | `map.preview`、`map.apply` | dryRun 只预览，批准使用原 previewId |
| P3d | `explore.notebook.init`、`explore.notebook.status`、`explore.notebook.graph`、`explore.notebook.resource`、`explore.notebook.link`、`explore.notebook.visit`、`explore.notebook.block`、`explore.notebook.path`、`explore.notebook.report` | `same` | 记录归属、路径和报告一致 |
| P3d | `explore.check-agent`、`explore.plan`、`explore.path`、`explore.delegate`、`explore.review` | `task.start` | kind 同命令名，核对外发范围与预算 |
| P3d | `explore.handoff` | `same` | 仅返回已授权的审阅材料 |
| P3d | `flow.list`、`flow.get`、`flow.bind-figma`、`flow.agent-spec`、`flow.review-plan`、`flow.review-bundle`、`flow.validate` | `same` | 核对 Flow 版本、绑定和校验结论 |
| P3d | `flow.clean`、`flow.generate-test`、`flow.review-capture-figma`、`flow.review-report`、`flow.review-capture-runtime`、`flow.review-run` | `task.start` | kind 同命令名，核对生成物、比较结果和证据 |

## VS Code（83）

| 批次 | 当前入口 | 目标方法或任务 | 迁移验收 |
| --- | --- | --- | --- |
| P1 | `connect`、`disconnect` | `session.open`、`session.detach` | 断开只释放本端引用 |
| P1 | `discoverVmService` | `session.discover` | 调试输出由扩展收集，候选由服务校验 |
| L | `agentWorkflow`、`searchMockApis`、`clearMockApiSearch`、`toggleActiveMockRules`、`copyMockEndpoint`、`copyMockRuleJson`、`inspectWebSocketMockCall`、`copyStateProviderValue`、`openRiverpodSetupHelp` | `local` | 界面筛选、复制、说明和查看本地选中项 |
| L | `openMockConfig`、`openWebSocketMockProfile`、`openFormRules`、`openScript`、`openTestSource`、`openVisualEditor`、`openFlowJson`、`insertFormFieldSelector`、`insertRecordedTest` | `local` | 保留编辑器打开、光标和未保存缓冲区操作 |
| P2 | `startRecording`、`stopRecording` | `task.start`、`recording.finish` | 同一 Flow 只发布一次 |
| P2 | `confirmRecordingCheckpoints`、`importDartVerification` | `recording.update` | 按版本提交确认点或导入证据 |
| P2 | `verifyRecording` | `task.start` | kind 为 recording.verify，回放核对 |
| P2 | `openRecording` | `recording.get` | 还原帧、选择和验证结果 |
| P3a | `takeScreenshot`、`takeLongScreenshot` | `app.screenshot` | fullPage 区分长图 |
| P3b | `reloadMocks`、`reloadWebSocketMocks`、`reloadFormRules` | `resources.list` | 重新索引三类规则 |
| P3b | `createMockConfig`、`createWebSocketMockProfile`、`createWebSocketMockProfileFromCall`、`createFormRules`、`addAnalyzedFieldToFormRules`、`createFormRulesFromLastAnalyze`、`appendLastAnalyzeToFormRules` | `resources.write` | 校验 revision，编辑器内草稿仍由用户保存 |
| P3b | `applyMockRule`、`applyDefaultMocks`、`stopMockRule`、`stopSandbox` | `mock.apply`、`mock.defaults`、`mock.remove`、`mock.reset` | 逐项对应，单规则移除不清除其他路由 |
| P3b | `applyWebSocketMockProfile`、`clearWebSocketMockRules`、`sendWebSocketMockPush`、`refreshWebSocketMockCalls`、`clearWebSocketMockCalls` | `ws.apply`、`ws.clear`、`ws.push`、`ws.calls`、`ws.clearCalls` | 逐项对应，核对推送次数 |
| P3b | `analyzeForm`、`fillForm`、`fillFormWithRules` | `form.analyze`、`form.fill` | 保留规则路径及数据索引 |
| P3b | `refreshStateProviders`、`readStateProvider`、`overrideStateProvider`、`watchStateProvider`、`unwatchStateProvider` | `state.list`、`state.read`、`state.override`、`state.watch`、`state.unwatch` | 逐项对应，最后一个观察者离开时退订 |
| P3c | `reloadScripts` | `resources.list` | 只更新脚本清单 |
| P3c | `refreshTests`、`refreshTestFile` | `tests.catalog` | 保留单文件刷新 |
| P3c | `runCurrentTest`、`runWorkspaceTests`、`runScript` | `task.start` | 前两项为 run，最后为 script |
| P3c | `stopTests` | `task.cancel` | 只取消选中运行 |
| P3c | `recordAfterTest` | `task.start` | run 成功并确认后再启动 recording |
| P3c | `openFailure`、`openTraceViewer`、`showLastTrace`、`openRunViewer`、`openExportedRun`、`showLastRun`、`viewTestRun`、`viewScriptRun` | `artifacts.show`、`artifact.read` | 复用授权工件，离线导出包仍可本地查看 |
| P3c | `generateTestReport` | `task.start` | kind 为 artifacts.report |
| P3c | `openTddLoop`、`refreshTddLoop`、`tddTakeOver` | `tdd.status`、`tdd.takeOver` | 前两项读取，接管单独授权 |
| P3d | `createFlow` | `resources.write` | 创建前检查目标不存在 |
| P3d | `openFlow`、`refreshFlows`、`createFlowReviewPlan`、`createFlowReviewBundle` | `flow.get`、`flow.list`、`flow.review-plan`、`flow.review-bundle` | 逐项对应 |
| P3d | `cleanFlowFile`、`generateFlowTest` | `task.start` | 分别为 flow.clean、flow.generate-test |

## Studio 项目方法（25）

| 批次 | 当前入口 | 目标方法或任务 | 迁移验收 |
| --- | --- | --- | --- |
| P0 | `project.open` | `same` | 每个窗口取得自己的访问句柄 |
| P1 | `task.start`、`task.replay` | `task.start` | 分别为 explore、replay |
| P1 | `task.snapshot`、`task.pause`、`task.resume`、`task.cancel` | `same` | 变更前核对控制权及运行 ID |
| P3a | `devices.list` | `same` | 统一设备占用 |
| P3b | `resources.list`、`resources.read` | `same` | 静态索引保留未信任模式 |
| P3b | `resources.action` | `split` | 按下表逐项替换，最后一项切换后移除通用入口 |
| P3c | `tests.catalog` | `same` | 按文件和用例定位 |
| P3d | `resources.agent` | `split` | 按提案流程拆分 |
| P3d | `explore.plan`、`map.refresh` | `task.start` | kind 同入口名，后者限定黑盒 |
| P3d | `map.snapshot`、`map.plan`、`map.coverage`、`map.evidence`、`map.changes`、`map.history`、`map.diff`、`map.preview`、`map.apply`、`map.discard` | `same` | 比较同一上下文下的快照、证据、审批与拒绝原因 |

## Studio resources.action（15）

| 批次 | 当前入口 | 目标方法或任务 | 迁移验收 |
| --- | --- | --- | --- |
| P2 | `record`、`stopRecording` | `task.start`、`recording.finish` | 录制任务与完成回执 |
| P3a | `probe` | `app.status` | 连接和 Bridge 版本 |
| P3a | `screenshot`、`longScreenshot` | `app.screenshot` | fullPage 分流 |
| P3b | `apply`、`remove` | `mock.apply`、`mock.remove`、`ws.apply`、`ws.clear` | 按 HTTP 单规则或 WebSocket 整组规则分流 |
| P3b | `routes`、`calls`、`push` | `mock.status`、`ws.calls`、`ws.push` | 逐项对应 |
| P3b | `analyze`、`fill` | `form.analyze`、`form.fill` | 按规则版本及字段校验 |
| P3c | `run`、`status`、`cancel` | `task.start`、`task.snapshot`、`task.cancel` | 测试或脚本统一任务控制 |

## Studio resources.agent（4）

| 批次 | 当前入口 | 目标方法或任务 | 迁移验收 |
| --- | --- | --- | --- |
| P3d | `start`、`status`、`approve`、`discard` | `task.start`、`task.snapshot`、`proposal.approve`、`proposal.discard` | 逐项对应，任务种类为 proposal，写入前再次核对版本 |

## 清单以外的入口

- Studio 的 host.hello 改为 server.hello，task.event 经 task.subscribe 接收。静态示例和本地绘制保留在 Swift。
- VS Code 录制画布的 setFrameIncluded、updateFlow 和 reviewRecordingCheckpoints 使用 recording.update 或 recording.get，cleanFlow 走 flow.clean。查看器的 stopRun、generateReport、requestSnapshot 分别接到 task.cancel、artifacts.report 任务和快照读取。选中、复制、跟随、打开源码和系统日志保留在客户端。
- 可视化测试编辑器对未保存缓冲区的编辑留在扩展，run-test 复用 run。静态文件监听只触发失效提示，运行结果以 Server 为准。CLI 的帮助、版本和输出格式留在本地。

维护时先构建 CLI，再比较 schema --json 的 data.commands[].path、清单 contributes.commands[].command 及 Host 分派字面量与各表第二列。每项恰好出现一次。新增 Webview 消息需同时检查是否引入独立执行路径。
