# Fliwright 平台级交互发现与探索引擎架构

**日期**：2026-12-13 · **修订**：2026-12-15 · **状态**：P0–P8 已实现，验收记录见专项清单

**交付计划**：[平台专项 TODO](../plans/2026-12-13-studio-interaction-discovery-engine-todos.md) · **客户端集成**：[Studio PRD §9–11、§14、§16](./2026-12-13-fliwright-studio-prd.md) · [Studio 总 TODO](../plans/2026-12-13-fliwright-studio-todos.md)

**地图契约**：[Living App Map 与 Git 集成](./2026-12-14-living-app-map-and-git.md) 是增量校准、版本隔离、Discovery Overlay 和审核写入的设计依据，从 P0 生效。

**后续工作流提案**：[有源码先编目、无源码逐屏发现与登录协作](./2026-12-15-exploration-workflows.md)。下文记录 P0–P8 的运行时发现与调度设计，新提案在其上定义完整功能探索任务。

## 1. 决策

交互发现是 **Fliwright 平台能力**。开发者、CI 和 Agent 不安装 Studio 也能通过 CLI 发现交互、探索、查询和重建地图、生成候选测试、执行测试并分析证据。Studio 是原生 macOS 客户端，不是引擎的运行前提。

采用 **CLI First**：先在共享 Runtime 实现能力，通过无界面的 CLI 验收，再接入 Studio。CLI 与 Studio Host 是同一套能力的两个适配层；引擎不依赖命令行解析、Studio Host、Swift、窗口或 Metal。先行开发的离线画布不受此顺序限制，但不能代替引擎验收。

**Flutter 运行时发现为基础，Dart 源码分析补全候选，Agent 按需解释**。引擎回答「这个页面的哪些区域支持哪些动作、依据是什么、现在能否执行」。独立的探索调度器回答「下一步做什么」。发现本身不点击、不滚动、不调用业务回调，也不依赖模型。

这解决两个不同的问题：源码能发现当前还没出现的入口和分支，但不能给出当前设备的点击坐标；运行时能定位已经构建的区域，但不能仅凭当前 Widget 树列举其他业务状态下的所有功能。两者通过稳定标识与证据关联，不互相替代。

**任务输入**：CLI 参数或结构化输入与 Studio 表单表达相同的设备、具名 Scenario、范围、访问模式和预算。无需 Prompt，默认 Robot，复杂任务推荐 Hybrid。黑盒 / 白盒与策略独立，必须显式选择；继续探索可指定页面、交互目标或未覆盖分支，不传画布坐标。

## 2. 数据流与职责

### 2.1 共享实现与客户端

```text
终端 / CI / Agent → Fliwright CLI ────────────┐
                                             ├→ 跨平台 Runtime → Core / Vitest / 设备能力
macOS Studio → Coordinator → IPC → Studio Host ┘                → Bridge / Dart Analyzer
```

第一版用 TypeScript / Node.js 实现共享 Runtime，复用已有 Core、Scenario、设备租约、Vitest 和证据链路。Flutter 内观察与白盒分析分别由 Dart Bridge 和独立的 Dart Analyzer 承担。不为跨平台另写一套执行器。无头指不需要桌面客户端，实时发现仍需可连接的 App 和 Bridge；离线地图查询与重建只需本地记录。设备能力按宿主平台检测，缺失时返回原因，不隐式启动 Studio。

### 2.2 运行数据流

```text
Flutter Bridge ── 当前视图、语义、动作、几何 ──┐
                                              ├─ 交互发现引擎 ── 交互目录 ── App Map 热区
Dart 源码分析 ── 声明、条件、潜在结果（白盒）──┘                     │
                                                                    ▼
                                     可选 Agent 建议 ──→ 探索调度器（待探索队列）
                                                                    │
                                               授权、预算、租约、实时复检
                                                                    ▼
       下一轮运行时观察 ←── 结果与证据 ←── Fliwright 现有执行链路
                              │
                              └── 本地 Trace → Living App Map 增量校准 → 本地投影与覆盖
                                                       └→ Discovery Overlay → 审核后写入项目 JSON
```

| 边界 | 负责 | 不负责 |
| --- | --- | --- |
| Flutter Bridge | 在 App 内读取 Element、RenderObject、Semantics、控件能力和命中结果 | 业务路径规划、源码索引、模型调用 |
| Dart 分析器（白盒） | 解析项目内的 Dart 声明、回调绑定与可解析的条件分支，输出候选 | 推断屏幕坐标、运行项目业务代码、宣称已访问 |
| 共享 Runtime · 交互发现 | 调用 Core，归一化、关联、去重并索引候选和观察 | 发起手势、修改业务状态或决定风险授权 |
| 共享 Runtime · 探索调度 | 管理队列、场景、回溯和预算，通过现有 Fliwright 能力执行并记录结果 | 直接调用 Dart 回调绕过 UI，或以模型判断替代运行证据 |
| 共享 Runtime · Living App Map | 增量匹配页面和状态，校准实际转移、查询路径、统计覆盖，维护待审变化与项目定义 | 从一次缺席推断下线、自动落盘项目定义或把候选当作已观察路径 |
| 可选 Git 适配 | 读取工作树上下文和历史地图；获准白盒任务可分析源码变化 | 切换分支、暂存或提交文件、把 Git Diff 当作运行证据 |
| 测试执行与验证 | 将路径转换为可审查的候选，复用项目 Vitest、断言和运行报告 | 以探索成功替代确定性测试通过 |
| Agent Gateway | 解释功能、建议表单数据、识别疑似自绘区域、辅助选择目标 | 直接派发输入、放宽权限或写入已验证结果 |
| CLI | 解析参数、选择会话、输出结构化结果与退出码 | 实现独有的发现规则、策略或统计逻辑 |
| Studio Host | 协商能力、转接本地 RPC、转发任务事件和工件引用 | 私有实现引擎、为每步动作启动 CLI 进程 |
| macOS Native Studio | SwiftUI 管理表单和检查器，AppKit 管理窗口与输入，Metal 绘制预览、路径与热区 | 持有第二份权威地图、探索队列或测试判定逻辑 |

以上是逻辑分工，不预设新增工作区包或公共 API。Cloud 只回归固定测试，不上传、读取或回写本地地图；在 CI 中直接运行 CLI 不改变这条约束。

### 2.3 CLI First 与任务所有权

当前 CLI 支持黑白盒 `app discover`、无头地图、黑盒只读 `map refresh` 和 Robot、Hybrid、Agent 任务。白盒索引、探索和 Git 影响分析均需 `--mode whitebox --trust-project`。运行 `fliwright schema --json` 可核对本机 CLI 已注册的命令。通过 `map coverage` 获取分组报告，按 `evidenceId` 用 `map evidence` 读取本地证据。

| 能力 | 拟议 CLI 入口（省略 `fliwright`） | 共享结果 |
| --- | --- | --- |
| 当前页发现、白盒索引 | `app discover`、`discover index` | 带版本的交互目录、观察或静态候选；索引仅限获准白盒 |
| 任务与回放 | `explore start/status/pause/resume/stop`、`explore replay` | 任务标识、进度、停止原因、尝试与 Trace 引用 |
| 地图与报告 | `map summary/surfaces/path/coverage/rebuild` | 页面、可达路径、覆盖分子与分母、索引版本和证据 |
| 地图演进与审核 | `map status/changes/diff/history/impact/refresh/apply/discard` | 区分工作树差异、待审变化、影响推断与本地证据；仅授权的 `apply` 写项目地图 |
| 生成与验证 | 扩展已有 `generate-test` 接受路径引用，复用 `run` 和工件查询 | 候选文件 Diff、独立测试结果与证据 |

- 短命令可直接调用共享实现。沿用 CLI 的命令 Schema、`--input`、`--json` 单一版本化结果、错误码与退出码；进度不得混入 JSON 结果。无交互环境缺少授权时返回阻塞原因，不默认同意。
- 长任务由持有该会话的 Runtime 管理。CLI 可独立启动会话，也可显式连接已有会话；Studio 通过常驻 Host 的本地 JSON-RPC 接入。两端控制同一任务时只有一个执行者持有设备租约和队列，地图写入按项目串行化。同一项目内重复提交相同 `requestKey` 和参数返回原任务，参数不同时报告冲突。
- 按 `projectId / taskId / runId` 定位运行实例，事件按 `seq` 排序。重复事件忽略，漏事件或重连先取快照再续订；暂停、恢复、取消按任务能力处理。丢失执行上下文时报告中断，不自动重跑。截图、日志和快照传工件引用，不传大块 JSON。
- 相同固定输入在 CLI 与 IPC 下允许传输格式、请求 ID 和显示文案不同；目标身份、动作、阻塞原因、转移、覆盖口径和测试判定必须相同。

## 3. 如何发现可交互区域

### 3.1 运行时：识别动作，而非猜测按钮外观

先读取当前 Flutter 视图内已构建的元素及其语义动作，再由控件适配器读取实际回调和启用条件。按目标列出可能的动作，一个区域可以同时支持多种手势。组件类型、文本、截图或 `hitTest` 单独出现都不足以证明支持某个动作。

| 目标 | 能力证据 | 必须处理的反例 |
| --- | --- | --- |
| 标准按钮、自定义按钮、`InkWell`、`ListTile` | 非空回调、启用状态、Semantics 动作 | 禁用按钮仍可见；包装层与内部手势层不重复计数 |
| `GestureDetector` | 分别识别 tap、doubleTap、longPress、拖动方向等绑定 | 仅绑定 `onPanUpdate` 不生成 tap；父级拖动与子级点击均保留 |
| 输入框、开关、滑块 | 可编辑性、`readOnly`、`onChanged`、可调整范围 | 只读输入框可选中文本，不代表可以写入 |
| 滚动容器、分页、滑动项 | 轴向、可滚动范围、可用方向和当前偏移 | 未构建的列表项不能假装已发现；滑动可能触发删除 |
| 自绘区域、复杂手势 | 自定义语义区域、已知适配器或实际操作记录 | 没有可靠证据时仅标记待确认，不按图片坐标盲点 |

每次观察绑定视图、帧或快照版本、页面状态和截图。Bridge 提供结构、语义和动作证据，Runtime 按版本化规则分别计算结构、交互等指纹；只有同类环境下的可比观察才用于差异判断。记录变换到该视图逻辑坐标系的边界、裁剪后的可见区域及命中采样点。中心被遮挡时可以在区域内有限采样；命中子元素不保证祖先最终获得手势。无可靠点或目标有歧义时不自动执行。

发现阶段只读。需要滚动、展开或关闭遮挡层时，作为单独动作交给调度器。执行前重新定位并核对动作、启用状态、视口、遮挡及布局稳定性；若发生滚动、重建或页面切换，先重新观察。只有操作后的结果证据才能说明实际发生了什么。

### 3.2 白盒：从源码发现尚未出现的入口

在用户信任项目并明确选择白盒后，以 Dart Analyzer 的解析结果为输入，优先分析项目内组件实例、命名参数、回调引用和可追踪的自定义组件参数转发。收集条件构建、回调启用条件、导航、弹窗、菜单、状态修改及相关分支。记录项目相对路径、声明符号、调用位置、项目版本和可解释的匹配依据。

只对能解析的部分建模。动态路由、服务端配置、跨层间接调用等无法解析时保留未知结果，不猜测目标，也不执行回调来求值。工作树与运行构建无法对应时标记版本不确定，不能用源码覆盖实际观察。

在 Flutter 项目根目录执行 `fliwright discover index --mode whitebox --trust-project --json`，将构建时源码快照的 `data.revision` 随构建保存。快照覆盖根目录和 `pubspec.yaml` 的 `workspace` 成员下的 `lib/**/*.dart`，支持显式成员路径和单层 `*` 目录段。`roots` 和 `fileCount` 可用于核对扫描范围。Git 影响分析按各自提交的工作区声明读取源码。

`routes` 从 `GoRouter.routes` 展开注册路径，按 `router` 定位入口文件。使用 `kind` 区分页面与纯重定向，按 `conditions` 核对条件注册，按 `unresolvedRoutes` 检查未解析位置。`NavigationBar` 的目的地以各自的 Key 关联点击动作，能追踪到 `goBranch` 时提供分支起始路径提示。注册路径、动态参数实例和同路由内的页面状态分别核对，实际访问须有运行证据。

下例用 `BUILD_ID` 表示这份构建记录。在已连接的会话里，先从发现结果的 `data.associations` 选取 `matched` 项，用该项的 `actionId` 与 `branches[].instanceId` 指定动作和分支。

```sh
fliwright app discover --mode whitebox --trust-project --build-id "$BUILD_ID" --json
fliwright explore start --mode whitebox --trust-project --build-id "$BUILD_ID" \
  --scenario member --scope branch --branch "$BRANCH_ID" --allow-action "$ACTION_ID" --max-steps 1 --json
fliwright explore status --mode whitebox --trust-project --task-id "$TASK_ID" --json
fliwright map summary --mode whitebox --trust-project --json
```

`source.version` 仅在传入的构建摘要与当前快照一致且解析完整时为 `matched`。版本不确定时阻止按源码分支派发。`scenarioRequests` 列出尚未观察到的候选。仅当实际转移的目的页唯一匹配已关联动作的候选时，Trace 才记录 `matchedBranchId`，可从 `map summary` 的 `branchEvidence` 追溯。

黑盒任务不启动源码分析，不向队列、模型、提示词或覆盖分母注入白盒索引、关联源码位置或派生分支。切换模式须新建隔离的任务上下文，不能仅隐藏 Inspector 中的源码字段。

### 3.3 Agent：解释而不裁决

优先使用结构化交互目录，必要时提供经过授权和脱敏的截图、目标上下文及操作结果。Agent 可建议业务名称、表单输入、功能分组、待检查的视觉区域或需要的 Scenario。建议携带来源与证据，不能单独把目标提升为可执行、已访问或测试通过。功能分组是可修订的派生视图，不是页面或目标的身份。

## 4. 统一交互模型

沿用 PRD 的 `Surface → State`、`Transition`、`Observation` 和 `Trace`，增加以下逻辑记录。字段为契约语义，不冻结序列化格式。

| 记录 | 关键内容 | 生命周期 |
| --- | --- | --- |
| `InteractionTarget` | `targetId`、所属 Surface、语义定位、业务作用域、来源引用 | 跨观察复用的逻辑目标，不含坐标 |
| `ActionSpec` | 目标、动作类型、方向或参数类别、前置条件、风险 | 同一目标的点击与长按是两个动作 |
| `BranchCandidate` | 动作、条件、潜在结果、源码或推断证据、版本 | 未执行的假设，不生成已观察的 Transition |
| `TargetObservation` | 逻辑目标、State、快照、可见区域、临时引用、各动作可用性及原因 | 只适用于该次观察，失效后重取 |
| `InteractionAttempt` | 任务、动作、起始状态、前后观察、结果、证据引用 | 进入 Trace；成功派发不等于命中预期分支 |

**身份与合并规则**：

1. 在同一 Surface 内优先使用作用域明确的稳定 Key、语义标识和列表项业务标识；其次使用组件调用位置、父级语义与动作组合。行号、坐标、运行时对象 ID、文案或截图均不能单独作为持久 ID。
2. 父子包装层只有在目标、动作及语义归属一致时才合并。列表中同一源码生成的不同实例保留实例上下文；相同模板可按业务类别抽样，未操作的实例不能计为已覆盖。
3. 关联有多个合理解释时保留各自证据并标记 `needs-review`。同一目标在不同 State 下可用性可以不同。运行时禁用优先于静态声明，当前未出现不代表源码分支不存在。
4. 项目地图只保存经审核的稳定定义和必要摘要。完整证据沿用 runs/artifacts；待审内容与裁决留在仓库外的本地 Overlay。临时引用、设备私有信息、凭据和真实输入不进入项目文件。

**三项独立判断**：是否存在候选、当前是否允许且能够操作、执行后观察到什么。保留阻塞原因，如禁用、屏外、遮挡、待授权、无可用场景、定位不确定。实际交互可产生页面跳转、弹层、原地状态变化、无可见变化或结果未明；不能将每次点击都绘制成导航边。只有本地确定性测试通过才能标为 `locally-verified`。

### 4.1 P0 增量更新契约

- **身份与版本**：`entityId` 跨改版保留。分开记录 `schemaVersion`、定义的 `semanticRevision`、可选 Git 版本和实际 `observationContext`。构建、具名场景、模式及可见范围决定可比性；Git 提交相同不代表运行状态相同。
- **增量输入**：每个观察和尝试带稳定来源及去重键。手动操作、录制、测试和探索只更新本机证据与受影响的地图投影，未访问区域不删。单次未见、源码删除均不能直接下线；复查不可比时保留阻塞原因。新版本不继承旧版 `locally-verified`。
- **审核输出**：发现提案携带 `changeId`、对象、前后版本、上下文、证据、依赖与冲突。基线、工作树 JSON 和 Overlay 分层读取；预览绑定工作树、`projectRevision`、`overlayRevision` 及所选变更。过期拒写，放弃不删证据。`map rebuild` 只重建派生数据；分支切换不套用旧提案。
- **权限**：白盒标记随数据跨缓存、历史和投影保留；黑盒从输入隔离源码及派生影响结果。自动采集、运行、写入项目是不同授权，均不隐含 Git 操作授权。

## 5. 自动漫游与覆盖收敛

1. **启动**：选择整个 App、指定 Surface 或分支。准备设备租约和具名、可组合的 `TestScenario`；登录态通过 `auth.seedLoggedIn` 准备。非首页起点只重放已记录的本地路径，无法到达时请求补录或补充场景。
2. **建队**：以「Surface、State、目标、动作、参数类别、场景、待验证分支」去重。按任务隔离队列，限制滚动次数、重复列表样本、输入组合和单项重试。源码独有候选先请求满足前置条件，不直接派发手势。
3. **排序**：先广度发现 Tab、菜单和主要页面，再深入模块，最后补充不同 Scenario / Mock 下的分支。优先未探索且可达的低风险项；收益相同时按回放成本和稳定标识排序。Robot 不调模型，Hybrid 只在规则不足时求助，Agent 模式也经过同一执行门槛。
4. **执行**：校验授权、租约、剩余预算和实时目标。默认只使用测试数据，禁止真实交易、支付、发送和外部写入；未知风险先暂停确认。不得通过直接调用回调或硬跳路由伪造路径。
5. **观察与回溯**：记录前后证据，合并新目标，沿已知路径返回或重新准备场景。回放偏离预期时停在最后可信状态。操作结果未明先核对证据，不盲目重试。暂停、人工接管或重连后重新观察再调度。
6. **停止**：队列中无可执行项、连续多轮无新增且达到配置阈值、预算耗尽、用户取消分别报告。保留受阻、未尝试与待确认清单；「本轮已收敛」不表示「所有功能已发现」。

### P5 黑盒 CLI 使用与限制

在可信测试项目中运行。先用 `app discover --mode blackbox --json` 读取当前帧的动作 ID。登录态由具名组合场景的 `auth.seedLoggedIn` 准备。场景可以重置首页，非首页起点需已有本地路径。启动会实际执行场景配置，包括存储、Mock、认证和导航层。只想读取当前页面时使用 `map refresh`。

```sh
fliwright map refresh --surface "$SURFACE_ID" --json
fliwright explore start --mode blackbox --scenario guest --build-id debug \
  --request-key guest-check-1 --allow-action "$ACTION_ID" --max-steps 8 --json
fliwright explore status --task-id "$TASK_ID" --json
fliwright explore replay --mode blackbox --scenario guest --build-id debug \
  --session "$SESSION_ID" --surface "$SURFACE_ID" --allow-action "$ACTION_ID" --json
fliwright session close --session "$SESSION_ID" --json
```

- 可指定 `--vm-url`、`--device-id` 或已有 `--session`。启动返回 `taskId` 和 `sessionId`。同一工作树上下文重复同一请求键返回原任务，参数冲突退出 4。使用 `explore pause/resume/stop --task-id <id>` 控制任务，暂停期间保留租约，计时继续。停止后可单独关闭会话。
- 默认策略为 `robot`。`--strategy hybrid` 在首选项同级或只剩阻塞项时请求建议，`--strategy agent` 可逐轮请求。模型调用按 `--model-budget` 限次，默认 4 次，`--model-timeout-ms` 默认 3000 毫秒。建议输入为临时序号、动作类型、导航分类和可选性，`--share-results` 仅附上一步结果类别。截图留在本地。运行时加载可信的场景配置，白盒任务另行启动独立的 Dart 源码索引。一个会话同时运行一个探索任务，输入串行派发。仅允许审核过的 `tap` 和 `scroll`，每个动作分别提供 `--allow-action`，回放同样检查。未授权项留在 `pending`，可在核对后用新请求提交许可。危险关键词会阻止派发。控件身份无法证明后端副作用，测试环境仍需隔离真实交易和外部写入。
- `--scope` 支持 `app`、`surface`、`target`、`branch` 和 `impacted`。`--target` 接受稳定目标 ID，`--branch` 接受来源动作 ID，白盒还可传入分支实例 ID。可配合 `--surface` 指定起点。不同分支条件通过具名场景提供。仅有单个视图且能唯一定位稳定页面时才调度。当前状态摘要使用可用性、控件值、滚动位置和弹层信息，无法直接判断业务数据是否变化。
- 默认 32 步、60 秒、3 次滚动、3 个列表目标、连续 5 次探索没有新队列项时停止。回放计入步数。任务在本机按尝试保存 Trace，路径要求构建、场景、环境和起始状态匹配。结果未知时只补观察，回放偏离保留 `lastTrusted`。会话丢失返回 `lost` 和最后可用快照。没有待执行项或到达预算均不能证明全覆盖。

### 增量复查

`impacted` 范围从可疑目标、相邻入口和出口、已知路径及关联场景生成复查队列。黑盒只用获准的地图与运行观察；白盒可结合 Git Diff 与 Dart Analyzer 追踪公共组件和路由影响。只读刷新不导航，需要到达目标时走相同的授权、回放和预算流程。范围不确定时标注未知，建议扩大复查，不自动跳过必跑测试。

### 示例：一个热区，两条分支

白盒分析发现 `AssetCard.onTap` 按认证状态进入提现页或认证页。首次运行只能观察到一张卡片和一个点击动作。已认证测试场景点击后实际到达提现页，生成一条 Transition；另一条仍是候选。切换到未认证测试场景，重新定位同一目标，实际到达认证页后才确认第二条路径。探索停在页面入口，不提交提现。

此时交互目标覆盖为 **1/1**，动作覆盖为 **1/1**，已知分支覆盖从 **1/2** 变为 **2/2**；没有运行断言时，不产生测试通过记录。若缺少未认证场景，应显示 **1/2，缺少场景**，不能把分母缩减为 1。

## 6. App Map 查询、展示与报告

共享 Runtime 先提供无界面的地图查询和报告。Studio 只消费版本化地图投影和观察，视口、布局和选择状态不进入页面身份、路径代价或覆盖统计。

- **默认**：显示已审定义与有运行证据的本地增量，区分待审和待复验，静态候选不画成实际边。热区和轨迹默认隐藏；Changes 区分工作树 Diff 与 Overlay，History 不切分支。
- **查看热区**：选中页面后打开交互层，将同一份观察中的可见区域映射到截图纹理，再应用画布平移与缩放。没有对应截图或几何信息时只列出目标，不在其他截图上绘制猜测坐标。
- **检查目标**：Inspector 显示动作、可用性、证据、已观察路径、待验证条件和阻塞原因。白盒可查看源码。按上下文提供继续探索、重放、查看证据或生成候选断言；历史截图不能直接驱动当前设备。
- **解释覆盖率**：按项目版本、黑盒 / 白盒、探索范围、场景集合和目录快照统计，显示分子与分母。页面看实际访问，目标看是否执行过有效交互，动作看不同动作是否执行，分支和状态看是否有匹配结果证据，测试验证另计。阻塞项留在已知集合；不可枚举项单列，分母为空显示「暂无基准」。不同口径不直接比较。

## 7. 实现顺序与验收

现有 [snapshot.dart](../../../packages/fliwright-bridge/lib/src/extensions/snapshot.dart) 使用组件类型集合，回调名提取依赖调试字符串；[inspect.dart](../../../packages/fliwright-bridge/lib/src/extensions/inspect.dart) 有角色与命中判断；[actionability_gate.dart](../../../packages/fliwright-bridge/lib/src/actionability_gate.dart) 提供执行前检查且可能尝试滚动。复用这些基础，但不把当前角色推断、调试字符串或会滚动的执行检查当成只读发现契约。

| 里程碑 | 必须通过的验收 |
| --- | --- |
| P0 · 共享契约 | 固定交互、任务、错误和证据样例；LM01–LM04 验证跨版本增量、工作树隔离、Overlay 与预览批准/过期拒绝，不依赖 Swift 或 Studio Host。 |
| P1 · Bridge 只读观察 | 固定 Flutter 样例覆盖禁用按钮、纯拖动、嵌套手势、遮挡、滚动列表与自绘未知项。 |
| P2 · 发现 CLI | 不安装 Studio，连续发现不改变 App 状态或 Git 工作区；验证结构化目录、指纹、待审去重、阻塞原因、错误和退出码。 |
| P3 · Studio 热区 | 消费 P2 同一观察，缩放后热区仍对齐；错帧不绘制。 |
| P4 · 无头地图 | 验证增量校准、路径查询、审核写入、冲突恢复、Git 语义比较及无 Git 重建；无需设备。 |
| P5 · Robot CLI | 无源码、无模型时完成定向复查、分叉、回溯、循环去重和预算停止；旧引用重新定位，危险动作不派发。 |
| P6 · Studio 任务控制 | 接入 P5，跨客户端暂停、恢复、取消和重连，不重复执行或计数；共享 Overlay，过期预览不写入。 |
| P7 · 白盒 CLI | 验证包装组件、条件回调、多实例、版本不匹配、双分支和 Git 影响传播；切回黑盒无信息泄漏。 |
| P8 · Hybrid / Agent 与报告 | 先以 CLI 验证模型离线降级、视觉误判不执行、分版本覆盖可重建及候选测试独立验证，再做 Studio 一致性验收。 |

P3、P6 是原生客户端集成点，不是 P4、P7 的前置条件。平台交付链为 P0 → P1 → P2 → P4 → P5 → P7 → P8。

如需扩展 Bridge 协议，应同时验证 Dart 端和 TypeScript 调用端；新增依赖或跨包边界须先完成仓库约束审核。采样密度、探索预算默认值及无新增阈值由固定场景实测决定，不影响上述职责与证据规则。
