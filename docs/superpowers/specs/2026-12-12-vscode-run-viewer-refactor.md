# VS Code Run Viewer 实时运行与回放重构

2026-12-12 实施规划。交互依据见 [Run Viewer 原型](../../../work/live-run-design/run-viewer.html) 和 [设计说明](../../../work/live-run-design/README.md)。时间轴回放与对比结果的既有约定见 [Trace Viewer 执行时间轴设计](./2026-11-19-trace-viewer-timeline-design.md) 和 [Parity 测试设计](./2026-12-10-parity-testing-design.md)。

## 1. 设计评审

**保留同一个编辑器面板、同一条时间轴和同一组选中状态。** 顶栏汇报整次运行，固定位置的状态带解释选中用例现在卡在哪里或如何结束。左栏同时呈现整次运行的用例与选中用例的步骤。时间轴控制下方画面和详情。选中已完成用例时可立即回放，顶栏仍显示整体运行状态并可停止运行。Parity 报告到达后，只改变状态带、左栏导航和下方证据区，保留同一时间轴与面板。

在 Chromium 中检查了原型的运行中、卡住、已结束和对比四种状态。约 1100、880、760px 的 Viewer 宽度下，外壳和主区没有横向溢出。760px 时普通详情移至画面下方，Parity 保持双列。原型每秒重建 DOM，实测键盘焦点在下一次刷新时回到 `body`。实现时用现有 React 视图增量更新，保住控件实例、焦点和滚动。播放按真实时间继续走现有实现。另测短高度和内容溢出，时间轴最高 300px，245px 最小值只在下方仍有足够空间时使用。

| 原型呈现 | 实现决定 |
| --- | --- |
| 当前节点 `10/12`，步骤树列出尚未执行的动作 | 用例 catalog 可以给出预期用例，动态脚本的未来步骤未知。状态带显示当前步骤或已记录节点数，步骤树随实际节点出现。运行尚未产生节点时显示准备中。 |
| 运行时当前画面 | 跟随时优先展示当前节点的最新已采集帧。可以回退到同一 attempt 的上一张截图并标出来源及时间。固定选中历史节点时展示该节点的证据。画面新鲜度与执行进展分别计时。 |
| 自动识别卡住 | 只为已开始的用例提示「可能卡住」。首期以 5 秒为默认值，按连续没有执行进展的时间计算。启动等待、截图更新和日志输出各自呈现。 |
| `仅看差异`、跳到首个差异 | `仅看差异`默认关闭，打开后显示所有非 `PASS` 字段。首个差异严格采用 `report.firstDifference`，它目前只代表 `MISMATCH`。只有 `INCONCLUSIVE`、`ERROR` 或 `CANCELLED` 时仍可查看对应项。 |
| 双端各自的状态、动作耗时、截图和日志 | 已有报告支持目标、字段、检查点截图、输入、就绪、诊断与清理。每端执行结论、完整耗时、动作专属截图、动作耗时和有归属的日志需要额外采集。已有报告明确显示缺失证据。 |

首期自动打开覆盖 **Tests** 视图发起的用例、文件和工作区运行，使用 `preserveFocus`。其他扩展测试入口仍登记活跃运行，用户可通过现有 `Show Last Run` 打开。保留当前命令 ID、历史回放和便携导出入口。脚本继续使用历史回放。实时脚本、客户端像素差异、Cloud 视图列在本轮范围之外。

## 2. 当前链路与重构边界

| 位置 | 现状和改动 |
| --- | --- |
| [扩展 `runTests`](../../../packages/fliwright-vscode/src/extension.ts#L1663) | 启动前已有 `runsRoot`、`runId`、取消控制器和测试目标。`onTestProgress` 目前只更新 Tests 树。这里登记活跃运行、分发测试进度并在成功、报错、取消时完成生命周期。状态索引和 Tests 树继续消费 runner 结果。 |
| [Vitest 进度](../../../packages/fliwright-cli/src/VitestProgress.ts#L8)、[attempt 写入](../../../packages/fliwright-vitest/src/AttemptContext.ts#L89) | `TestProgress` 只有文件、标题路径、用例状态、耗时和错误。`result.json` 可在 fixture 完成前出现，且运行中也会更新。`events.jsonl` 已记录节点、操作和证据增量。`run.json` 由 runner 父进程收尾时写出。复用现有 writer 和 [core 恢复逻辑](../../../packages/fliwright-core/src/RunProgressJournal.ts#L109)。 |
| [RunViewerService](../../../packages/fliwright-vscode/src/runviewer/RunViewerService.ts#L160) | 现在只加载单个 attempt 的 timeline、日志、Trace 和 Parity，缺少多用例索引与 journal 恢复。扩展该模块提供运行目录摘要，以及按键加载所选 attempt 的证据。 |
| [ViewerPanel](../../../packages/fliwright-vscode/src/viewer/ViewerPanel.ts#L118) | 当前目录改变会销毁面板。截图 URI 和快照请求共用一个可变 `runDir`。把整次运行的根目录与当前 attempt 的证据目录分别保存。复用 panel、CSP、ready 握手和同一 bundle，切换运行时更新 webview 的 `localResourceRoots`。 |
| [ViewerApp](../../../packages/fliwright-vscode/src/webview/viewer/app.tsx#L25) | 现在用截图 URL 和 `timeline.startedAt` 等判断身份，Parity 分支会替换整个主体。改用稳定的运行与 attempt 身份，由选中的 attempt 和实际证据决定展示。保留 `StepsPane`、`ExecutionTimeline`、`Viewport`、`DetailTabs` 和 Timeline/Actions 导航。 |

在扩展宿主保留一个活跃运行记录，持有 runner 的生命周期、用例摘要和当前运行代次。它在面板关闭后仍然接收进度。`RunViewerService` 负责读盘、缓存与归并，`ViewerPanel` 负责订阅可见性、URI 和消息。webview 用一条内部状态消息接收 `runKey`、单调 `revision`、整次运行摘要、选中用例和 `attemptKey`，以及该 attempt 的证据与可用性。选中 attempt 改变时才加载它的完整证据。面板选中历史运行或切换到新运行后，旧的轮询和请求结果按运行代次及 attempt 键丢弃。沿用当前产物格式和 runner 进度通道。源码、UI 树和诊断请求继续沿用现有入口，读盘请求与响应带 attempt 键，避免切换时显示串用例的证据。

### 状态和选择

- **运行、用例、attempt 各有状态。** 顶栏计数按用例计算。失败 attempt 在重试期间保留回放入口，用例继续显示运行中或等待重试。选中进行中的 attempt 显示 live，终态且有证据显示 replay，排队、跳过或无证据显示可解释的空态。`stalled` 是选中活跃执行的提示。停止后显示正在停止，等 runner 收尾才显示中断。自然完成时生效的是 runner 最终结论。
- **身份先于选择。** 用 `runRoot + runId` 区分运行，证据按实际 runner `testId + attemptId` 定位。有 catalog 或 `TestProgress` 的行用规范化源文件与结构化标题路径关联，保留数组层级。先处理同名、多项目和重试。匹配有歧义时继续展示各 runner 用例。若真实 Vitest 多项目夹具证明仅凭源路径无法可靠归并，在现有 `TestProgress` 上增加可选 opaque task ID，并让两个 runner 入口共用。排队名单只用已知且符合本次运行选择的用例。未拿到 catalog 时先显示启动中并随发现补齐。
- **跟随与手动选择。** 多 worker 时只要被跟随用例仍在运行，就保持该用例。用例结束后仅在另有活跃用例时跟随过去。「回到运行中」显式选最近有执行进展的用例，排序用稳定键消除并列抖动。手动选用例、attempt、步骤或截图暂停对应自动跟随，历史证据继续可读。状态带仍显示该 attempt 的实际执行前沿，尤其不要让手动浏览的步骤被误报为卡住节点。
- **同一 attempt 从 live 到 replay。** 不重挂组件。保留节点、截图引用、详情 Tab、筛选、展开、缩放以及滚动。只有选中对象确实缺失时才回退。切换 attempt 时按各自键保存和恢复视图状态，默认选最新 attempt。时间轴的 live 右端由当前时间投影，只延长仍 `running` 且有真实开始时间的条，完成条与历史截图保留时间锚点。选中终态 attempt 时使用其录像时间，即使整次运行仍在继续。
- **运行级动作。** `停止运行` 经 `ViewerPanel` 调同一套 `stopTests` 取消路径，并校验请求的 `runId` 仍为活跃运行。旧 tab 消息无法取消新运行。报告按钮按整个 run 的终态和 manifest 是否可用解锁。结束提示需要打开证据时按发起该提示的 `runId` 定位，避免 `openLatest` 被下一次运行抢先。

### 读盘和进展语义

1. 可见且正在查看活跃 run 时以 400ms 为初始轮询间隔。进度回调发现新用例或终态可触发合并刷新。运行开始、重新显示、重新打开、切换 attempt 和可见面板的最终收尾时立即读取。隐藏时只保留终态记录，重新显示再加载最终证据。同一时刻只允许一个刷新任务，收尾等在途读取退出后做最终读。隐藏、关闭、切换 run、扩展停用时清理定时器。历史运行按需加载。终态由 runner 返回并结合最终 manifest/result/timeline 裁定，避免把某个提前写出的 Parity report 或 attempt 结果当作整次运行完成。
2. 运行中只扫描本次运行的 `<runDir>/tests/*/attempts/*`，拿到 `result.json` 后按其身份校验目录。每个活动 attempt 保存最后有效结果，允许半行和暂缺文件在下轮重试。用 `(mtime, size)` 跳过未改文件。首期用 `recoverRunProgress` 重放发生变化且在 8MB 以内的 journal，应用其既有的序列和身份规则。用长运行测量读取与解析开销，超出刷新预算再引入增量解析。journal 超限时改用 timeline 快照和已收证据，标明数据可能不全。日志读取有界尾部、跳过半行并标注截断。按默认日志路径、单独配置的路径和未输出结构化日志分别验证。当前面板的时钟在 webview 本地推进，证据有更新时才发送新的详情。
3. 最终读取优先使用已有终态 `result.json` / `timeline.json`、Trace、Parity 报告和日志。中断时复用 runner 的现有恢复结果。遇到启动异常、缺失或损坏产物时，面板及时进入失败或中断，保留已收到的证据并呈现诊断。历史根目录 timeline、便携导出、仅 Parity/诊断证据的旧运行继续经现有 loader 打开。报告生成和 attempt 相对路径保持可用。
4. 执行新鲜度以真实的用例状态转换、operation/node 开始或完成等进展为准。文件 `mtime` 用于发现变化。重复状态、背景日志、截图补写和时钟刷新不重置卡住计时。优先显示正在运行的具体子节点，无子节点时可用运行中的 operation。连续 5 秒没有真实进展时提示「可能卡住」，真实进展到达时撤下提示。只有用例级事件（如 `recording.mode = off` 或普通 Vitest）时显示用例耗时与可用诊断，缺少步骤级证据时停在用例层。当前节点日志优先，缺失时可标明是该 attempt 的最后一条日志。
5. 继续通过 `workspace.fs` 处理 URI 型目录读取。本地读取优化仅用于 `file:`。`workspace.fs.readFile` 无范围参数，不在远端提供者上为取日志尾部读取无上限大文件。实时首期验证扩展宿主可访问的本地 runsRoot。远端 provider 的大文件降级、Parity `file:` 限制和现有 HTML 报告读取方式需要单独验收，先不要承诺远端完整功能。

## 3. Parity 的同面板呈现

在所选终态 attempt 有有效 `ParityReport` 时自动展开。顶部在整次用例计数旁展示所选 attempt 的 Parity 结论，状态带提供检查点导航与首个差异。左侧检查点树、压缩或展开的时间轴与双列证据共用一个选择。检查点优先按显式 ID 找 timeline 节点，对当前旧产物用已有 `Parity: <checkpointId>` 精确标题关联。仅报告证据时保留可选的检查点和字段行，时间轴维持空态。字段选中映射到所属检查点的 bar。预览里报告到达和 attempt 终态是同一帧，实际应等终态确认后再切换布局。

双列用共享滚动容器和逐行 Grid。字段按 `checkpointId + fieldId`、就绪按阶段、步骤键及出现次数对齐，缺一侧留出占位。输入不一致依据各字段的 `dependsOn` 与 `INPUT_MISMATCH` 展示对应键。共享判定行仅显示一次。目标列使用报告角色和 `kind`，Web/App 是本例标签。保留 `openDiagnostics`、清理异常和单侧缺图。日志若有真实角色标签可按行序并排，明确为各端自身顺序。没有标签时放在共用日志区。差异过滤时，优先切到当前检查点首个可见字段，其次切到可见检查点，全部通过时留在检查点摘要。

更准确的双端动作回放需要产物生产端协作。在 core 的 Parity 执行器记录带 `role + stepId` 的步骤开始和完成，含真实状态与时间。Vitest 沿用现有 recorder 和持久化队列，把它映射到同一 attempt timeline。单端执行结束和清理分别记录。checkpoint 的字段状态在双方都结束或明确失败后汇合。对 ordered 与逐端执行分别验收，checkpoint 可能跨两个相隔较远的真实执行区段，汇合节点只标比较发生的时刻。需要动作截图或双端日志时增加有界的显式采集并标记角色，报告可选字段与校验同步演进。旧报告继续显示实际可读的观测值、检查点截图和诊断。 [当前 ParityReport](../../../packages/fliwright-core/src/parity/contracts.ts#L152) · [当前 checkpoint 写入时机](../../../packages/fliwright-vitest/src/parity/createParityTest.ts#L56)

## 4. 实施顺序

| 阶段 | 实施与验收 |
| --- | --- |
| 1 · 单用例跑通 live → replay | 在 `fliwright-vscode` 接入扩展生命周期、attempt 读取和单面板更新。复用现有回放壳，接通状态带、节点和日志流、当前帧、停止和最终读取。用慢步骤验证运行前显示启动状态，首个 journal 节点和后续事件写出后 1 秒内显示。同一面板和 attempt 的证据选择跨终态保持。优先合并这一批，直接解决运行时没有反馈的问题。 |
| 2 · 工作区、多用例、重试 | 左栏用例列表、待运行状态、用例/attempt 选择、跟随和「回到运行中」。历史 picker 和按用例打开从同一运行选择所需 attempt。覆盖多 worker、测试标题含分隔符、重试、普通 Vitest、记录关闭、隐藏后重开、启动失败与取消。完成顶栏和时间轴限高、底部工具条、窄版和无障碍。 |
| 3 · 用现有报告合并 Parity | 实现状态带、检查点/字段导航、共享滚动双列和紧凑时间轴。通过现有报告、导出和 evidence-only 夹具，再移除 `ViewerMode`、mode toggle 和整页 `ParityView`。支持真实已有证据的全套结果状态与筛选。 |
| 4 · 补齐 Parity 动作和时序证据 | 在 core/Vitest 增加上一节的真实执行采集，旧报告用可用证据回放。用一份真实 Web + Flutter 对比运行验证动作耗时、角色与证据关联、时间锚点及部分失败。双端日志和动作帧有实际来源后再解锁对应展示。 |

## 5. 验证矩阵

| 层 | 必测场景 |
| --- | --- |
| 宿主读盘与状态 | 暂无目录和 `run.json`、并发写入、半行后补齐、序列或身份错误、旧响应延迟到达、取消时仍有最后一批证据、超限 journal/日志、纯历史和便携导出。假时钟覆盖 5 秒提示、真实节点变化撤下提示、只有日志持续输出仍提示。 |
| 扩展与面板 | 测试入口自动打开且不抢焦点。一张 tab 连续查看两个 run 与多个 attempt，截图、源码、UI 树路径指向正确。关面板不取消、重开取最新。报告只能在整个 run 完成后生成。旧消息不可停止新 run。测试索引与状态栏正常。 |
| Webview 状态与布局 | live clock 只更新相关区域，键盘焦点、Tab、滚动、缩放和筛选跨刷新保留。并行运行时固定查看一个失败或被重试的 attempt，可播放并返回当前运行。没有截图时占位正确。检查 1100、880、760px 和短窗口，深浅主题、减少动效、长用例名与超长字段。 |
| Parity | 聚合 `PASS/MISMATCH/INCONCLUSIVE/ERROR/CANCELLED`、输入不匹配、缺一侧、打开目标错误及清理失败。首个差异在状态带、树和判定行一致。过滤后无隐藏的字段选中。仅报告可浏览。收尾前后面板及时间轴不重新挂载。 |

现有 `ViewerPanel`、`ViewerApp`、`ExecutionTimeline`、`RunViewerService`、`ParityRunViewer`、`ExportedRunViewer` 与 `VitestRunner` 测试提供回归入口。实现后运行 `pnpm --filter fliwright-vscode test`、`lint`、`build`、`test:integration`，然后用扩展开发宿主跑带慢步骤和重试的 Flutter fixture。若第 4 阶段或任务身份调整涉及 core、Vitest 或 CLI，再跑相应包的测试与构建。稳定功能合并后按 `document-features` 再生成受影响的参考文档。
