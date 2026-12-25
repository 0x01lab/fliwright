# Fliwright Studio 产品需求文档

**版本**：v0.3 草案  
**日期**：2026-12-13，2026-12-14 修订  
**状态**：原生画布和 Host 基础已启动，平台级发现与探索待实现  
**产品形态**：Fliwright 平台的独立 macOS 原生客户端

## 1. 产品定义

Fliwright Studio 是一个面向 Flutter 项目的独立测试工作台。它将目前分散在
VS Code 插件、CLI、Vitest、设备工具和 Fliwright Cloud 中的工作整合到一个
项目级桌面应用中。

**平台提供能力，CLI 提供完整运行入口，Studio 提供原生交互体验。** 安装 Studio 不是
使用 Fliwright 的前提。开发者、CI 和 Agent 无需桌面即可发现交互、探索、查询地图、
重放路径、生成候选、运行测试、查看结果和证据。Studio 用户也无需打开终端。

Studio 的核心不是重新实现一个代码编辑器，而是让用户无需打开 VS Code，就能
完成：

- 准备本地 Flutter 测试环境。
- 发现、启动和管理 iOS / Android 模拟器。
- 在多台设备上观察和操作 App。
- 在 App Map 上查看交互热区，按规则探索未知功能，按需引入 Agent。
- 管理并运行确定性的 Vitest 测试。
- 查看和管理 Fliwright Cloud 回归任务。

复杂的业务代码开发、重构和深度调试仍然交给 VS Code。Studio 提供轻量的
TypeScript 查看和简单修改能力，并支持跳转到 VS Code。

## 2. 背景与问题

当前 VS Code 插件存在几个结构性限制：

- 设备视图主要围绕单个 VM Service 连接，而不是完整的设备清单。
- 模拟器、Flutter App、VM Service 和 Fliwright Bridge 的状态没有被清晰分层。
- 多台模拟器同时运行、选择和观察不方便。
- 依赖插件的图形化测试工作流需要打开 VS Code，带来额外的内存和启动成本。
- 设备生命周期管理与测试执行混在一起。
- Cloud 测试任务、Worker、测试计划和报告没有独立的桌面管理入口。
- AI 自主探索、用户画像和探索证据缺少统一的产品承载。

## 3. 产品愿景

让用户打开一个 Flutter 项目后，在同一个轻量桌面客户端中完成：

```text
准备环境
   ↓
启动设备和 App
   ↓
按规则或借助 Agent 探索未知功能，或运行已有测试
   ↓
查看证据和问题
   ↓
把稳定路径沉淀为文件形式的 Fliwright 测试资产
   ↓
在本地调试，或交给 Fliwright Cloud 回归
```

核心原则：

> 发现只读，调度器决定下一步，Agent 按需建议，Vitest 验证确定性，Cloud 回归固定测试。

## 4. 目标用户

### 4.1 Flutter 开发者

- 需要快速启动 App、连接 Bridge 和查看设备。
- 希望用自然语言探索复杂业务状态。
- 需要修改测试后快速重跑，不想为测试专门打开 VS Code。

### 4.2 测试开发和 QA

- 需要管理大量测试用例、测试集和运行配置。
- 需要在多台设备上并行验证。
- 需要查看失败证据、重放路径和问题发现。

### 4.3 团队和发布负责人

- 需要从项目中维护可审查、可版本管理的测试资产。
- 需要通过 Cloud 执行固定的回归测试计划。
- 需要查看 Cloud 运行、队列、Worker 和报告。

## 5. 非目标

第一版不做：

- 完整替代 VS Code 的 IDE、重构工具或复杂调试器。
- 重新实现 Vitest 或另一套测试运行框架。
- 用数据库取代项目中的 `.fliwright` 文件资产。
- 让 Cloud 读取或更新本地 App Map。
- 让 AI 未经确认修改业务源码、跳过断言或改变 Cloud 测试定义。
- 第一版支持一个 Persona 同时绑定多台设备。
- 提供 Windows / Linux 桌面客户端，或保证每个平台拥有相同的设备能力。跨平台要求针对无头 Runtime 和 CLI，设备与工具链按宿主环境检测。

## 6. 产品工作模式

Studio 使用项目模式：一个窗口对应一个 Flutter 项目，默认打开 App Map。Explore 和
Tests 从资源或选中对象进入，Cloud 独立打开。以下是三类工作流：

### 6.1 Agent / Explore

负责 AI Agent 交互和自主探索：

- 创建探索任务。
- 配置 Persona、Scenario、设备和预算。
- 观察 Agent 操作设备。
- 查看探索轨迹、证据和问题发现。
- 浏览持续更新的 App Map，按需查看热区、变更、历史和覆盖依据，审核后写入项目。
- 将探索路径转为候选 Flow 或测试草稿。

### 6.2 Tests

负责确定性的测试资产和本地执行：

- 从项目文件收集 Vitest 测试。
- 按业务层级、文件或列表查看用例。
- 管理固定和动态测试集。
- 选择设备、Scenario 和运行配置。
- 多设备本地运行和结果矩阵。
- 查看失败时间线、截图、日志和网络请求。
- 轻量编辑测试源码并重新运行。

### 6.3 Cloud

负责 Fliwright Cloud 的桌面管理：

- 查看测试计划、Build、运行队列和 Worker。
- 发起、取消、重试 Cloud 回归。
- 查看 Cloud 报告和执行工件。
- 从 Cloud 失败任务创建本地复现任务。

Cloud 继续保持现有模式：从项目指定版本拉取测试代码，在 Cloud Worker 中准备
App 并运行 Vitest。Cloud 不读取、不写入、不依赖 App Map。

### 6.4 共享能力

设备、项目环境、资源文件、运行任务和 Agent 侧栏是跨模式共享能力，不单独
作为顶层工作模式。

## 7. 项目与环境管理

### 7.1 首次启动

Studio 首次启动先进行环境检查，按需安装缺失组件。用户可以选择只启用 iOS
或 Android，避免下载不需要的平台资源。

环境检查分三层：

| 层级 | 检查内容 | 时机 |
|---|---|---|
| Studio 运行环境 | 本机 Node.js 版本、Server 资源、系统兼容性 | 首次启动 |
| 平台环境 | Xcode、iOS Runtime、Android SDK、Emulator | 首次启动或启用平台 |
| 项目环境 | lockfile、Vitest、Fliwright 包、Flutter/FVM、Bridge | 打开项目 |

### 7.2 安装策略

- Studio 只检测本机 Node.js 环境。缺失或版本不兼容时提示用户自行安装或切换版本，并提供重新检测入口。禁止随应用打包或自动安装 Node.js。
- Vitest、`@fliwright/vitest` 和业务测试依赖优先使用项目依赖。
- pnpm / Yarn 等包管理器按项目 lockfile 识别并准备。
- Flutter 优先复用本地或 FVM，缺失时提供安装引导。
- Xcode、iOS Simulator Runtime 和系统许可遵循 Apple 官方流程。
- Android SDK、Emulator 和 System Image 优先复用，缺失时提供官方安装流程。
- 需要管理员权限、账号登录或许可确认的步骤必须由用户明确授权。
- 不修改用户的全局 Shell 配置和已有 SDK 默认版本。

### 7.3 项目环境页面

项目环境页面显示每个组件的版本、来源、状态、修复建议和重新检查操作。
用户确认信任项目后，Studio 才允许安装项目依赖或执行项目配置代码。

## 8. 设备管理

### 8.1 设备模型

设备管理必须区分四种状态：

1. 系统设备状态：在线、关闭、离线、未授权、不可用。
2. App 状态：未安装、已安装、运行中、停止中、崩溃。
3. Bridge 状态：未连接、连接中、已连接、连接失败。
4. 任务占用状态：空闲、手动接管、测试中、Agent 探索中。

模拟器存在但 App 未启动，不应被视为“找不到设备”。

### 8.2 设备能力

第一版优先支持 macOS 上的 iOS 和 Android：

- 发现 iOS Simulator、Android Emulator 和可用真机。
- 启动、关闭、重启模拟器。
- 安装、启动、停止和卸载 App。
- 连接和诊断 Fliwright Bridge。
- 截图、长截图和录屏。
- 热重载、热重启和清理 App 数据。
- 置前系统模拟器窗口。
- 查看设备异常原因和修复建议。

### 8.3 内嵌与独立窗口

Studio 同时支持：

- 内嵌显示多个设备画面。
- 在设备画布中操作设备。
- 将设备画面弹出为 Studio 的独立窗口。
- 必要时打开系统原生 Simulator / Emulator 窗口。

内嵌优先采用画面流 + 原生输入事件的方式，而不是强行嵌入其他应用窗口。
实时画面不经过 Node.js、JSON 或 Base64；测试运行和画面预览相互解耦。

### 8.4 多设备

支持设备组和三种本地运行模式：

- 矩阵运行：每台设备运行全部测试。
- 分片运行：测试分配到多台设备并行执行。
- 独立运行：不同设备执行不同任务。

设备之间并行，单台设备内默认串行。每台设备拥有独立的 VM Service、Mock、
Scenario、日志、运行上下文和资源租约。

## 9. CLI First 与共享运行时

### 9.1 运行原则

所有本地发现、探索、地图分析、测试生成、执行与结果查询能力先通过 CLI 验收，
再接入 Studio。两端使用相同的输入校验、权限、执行逻辑、错误语义和证据格式。
窗口、画布布局、预览和菜单等纯展示交互无需 CLI 对应项。

CLI First 不要求 Studio 逐步启动 CLI 进程。以现有 Vitest 链路为例，两个入口复用
同一运行实现，`@fliwright/cli/run` 是现有程序化入口，不是要求引擎解析 CLI 参数：

```text
fliwright run  或  Studio → Coordinator → Studio Host
        ↓
@fliwright/cli/run
        ↓
Node 子进程
        ↓
项目依赖中的 Vitest
        ↓
@fliwright/vitest
        ↓
Fliwright Core / Native / Flutter Bridge
```

### 9.2 共享 Runtime 与 Studio Host

跨平台 TypeScript / Node.js Runtime 及其调用的现有模块负责：

- 项目和配置解析。
- Vitest 测试目录收集。
- 本地测试任务调度。
- 设备和 VM Service 关联。
- 子进程生命周期管理。
- 进度、日志、报告和工件收集。
- 交互发现、探索队列和预算、本地地图索引与覆盖统计。

CLI 可直接执行短命令或启动无头会话。Studio 使用本机 Node.js 启动 Fliwright Server，负责连接共享实现、
协商能力和转发请求、事件、工件引用，不独占上述能力。CLI 和 Studio 控制同一任务时
连接持有该任务的会话，不另建执行队列或抢占租约。CLI 的 `--json` 结果可独立用于 CI，
缺少设备能力、项目授权或运行上下文时给出机器可读原因，不依赖弹窗。

Vitest 和 `@fliwright/vitest` 优先从项目依赖解析，避免 Studio 升级改变现有
测试语义。

### 9.3 多设备执行

每台设备拥有独立的 Vitest 运行上下文和运行 ID。设备调度器负责分片、并发上限、
取消、失败隔离和设备租约；不直接依赖 Vitest Worker 来表达设备并发。

测试完成后释放 Vitest 进程；用户可以选择保留 Flutter App 以便继续调试。

## 10. AI Agent 与自主探索

### 10.1 Agent 能力

Agent 不是只读聊天机器人，而是能够通过 Fliwright 工具执行任务：

- 启动设备和 App。
- 准备 Scenario 和 Mock。
- 读取截图、Widget 树、Semantics、网络请求和应用状态。
- 通过稳定语义目标操作设备。
- 探索功能、发现问题和保留证据。
- 生成 Flow、测试草稿和 Mock 草稿。
- 分析本地或 Cloud 失败。

### 10.2 Agent 权限模式

| 模式 | 能力 |
|---|---|
| Ask | 读取项目和证据，回答问题，不执行变更 |
| Plan | 调研并生成执行计划，等待用户确认 |
| Agent | 在授权范围内操作设备、文件和测试 |

修改业务源码、提交代码、发布 Cloud 任务、产生外部副作用时必须单独确认。

### 10.3 Persona

Persona 描述“谁在使用 App”，Scenario 描述“App 处于什么业务状态”。两者
独立定义并组合使用。

Persona 可包含：

- 用户目标、经验和行为风格。
- 设备和系统版本。
- 语言、地区、字体比例和主题。
- RTL、高对比度、减少动画等环境设置。
- 网络限制和权限偏好。

第一版中一个 Persona 对应一台设备。需要跨设备比较时，创建多个参数相同的
Persona 实例。

### 10.4 平台交互发现与探索策略

[交互发现引擎设计](./2026-12-13-studio-interaction-discovery-engine.md)定义共享契约和验收。
发现只读取 Flutter 运行时证据，白盒可补充源码候选；不滚动、不点击、不调用业务回调。
探索调度器独占队列、回溯和动作派发，执行前复核权限、租约、预算和实时目标。空画布可
选择设备、具名 `TestScenario`、范围与访问模式启动，无需 Prompt；已有地图可从页面、
目标或未覆盖分支继续。同样的任务可通过 CLI 创建和控制。

| 策略 | 用途 |
|---|---|
| Robot | 默认策略，按交互目录确定性遍历，不调用模型 |
| Hybrid | 复杂任务推荐，规则不足时请求 Agent 建议 |
| Agent | 根据 Persona 和目标提出计划，由同一调度器复检与执行 |

探索任务必须拥有操作步数、时间、模型费用和并发预算。默认只允许测试数据，
禁止真实交易、支付、发送或外部写操作。

### 10.5 黑盒与白盒探索

- 黑盒探索：不启动源码分析，目录、队列、模型上下文、界面与统计分母均不引入白盒数据。
- 白盒探索：项目信任且任务获准后分析源码、路由和状态分支。静态候选不能证明当前可执行或已访问。

访问模式与探索策略独立，须明确选择；切换时新建隔离的任务上下文，不能只隐藏界面字段。

## 11. Living App Map

App Map 随应用持续演进，不是一次探索的截图集、Studio 私有画布或 Cloud 数据模型。
共享 Runtime 依据[Living App Map 与 Git 集成设计](./2026-12-14-living-app-map-and-git.md)
把项目定义与本机证据增量校准。CLI 可离线查询、比较、审核与重建，Studio 展示同一
投影并提交审核意图，布局和缩放不改变逻辑图。

### 11.1 模型

```text
App Map
├── Surface       逻辑页面
├── State         页面业务状态
├── Interaction   稳定目标、动作和适用条件
├── Transition    页面之间的操作转移
├── Trace         人工、Agent、Robot 或本地 Vitest 路径
├── Observation   截图、Widget 树、网络和日志证据
└── Finding       问题发现和审核状态
```

默认地图只显示 Surface 页面节点。用户点击页面后再展开 State，例如订单详情
下的待支付、已取消、加载中和接口异常。

### 11.2 页面识别

按以下顺序识别同一个页面：

1. Flutter Route / Navigator 信息。
2. 稳定 Key、Semantics 和可交互元素。
3. Widget 结构摘要。
4. 页面主要文本和业务角色。
5. 截图和视觉特征作为辅助。

截图不能单独作为页面身份，因为语言、主题、数据和设备尺寸会改变截图。

### 11.3 业务状态识别

状态识别优先使用：

- TestScenario 和 Mock 定义。
- Riverpod 或应用状态快照。
- 网络请求和响应。
- Widget 树、可见文本和可用操作。
- 最后才使用视觉或 Agent 推断。

状态必须保留置信度、来源和证据。无法可靠识别时标记为 `needs-review`，不强行
合并。

### 11.4 路径合并

人工操作、AI 探索、Robot 遍历和本地 Vitest 都产生统一 Trace。原始动作保留，
进入地图前归一化为语义目标、操作类型和状态转移。

地图合并时保留来源和可信等级：

- observed：曾观察到。
- explored：被探索过。
- interacted：执行过操作。
- candidate：形成候选路径。
- locally-verified：本地确定性测试验证通过。

同一 Trace 重导入不增加计数。只记录证据支持的实际转移；派发成功、静态分支或 Agent
猜测均不生成导航边。按版本、访问模式、范围、场景集合和目录快照分别统计页面、目标、
动作、分支、状态与测试验证，保留受阻项及原因。App Map 不读取 Cloud 结果。

### 11.5 增量更新与复验

手动操作、录制、测试、探索和热重载后的新观察均可更新本地视图，无需重新漫游整个
App。仅校准受影响的页面、目标与相邻路径。页面改版或改名保留稳定身份和测试关联；
拆分、合并或身份有歧义时要求审核。历史截图不能用于操作当前设备。

分别展示当前已观察、待复验、可比场景下未找到、疑似下线、已确认下线和待审核。
未登录、列表未展开、配置不同或预算不足不算下线。疑似移除不得自动删除或缩减覆盖
分母；新版本不继承旧版测试通过标记。刷新当前页面只读，重放和增量探索必须另获授权。

### 11.6 Discovery Overlay 与审核

- 当前地图区分已审定义、证据支持的待审变化和历史待复验项。发现即时可见，默认不改项目文件，未保存变化重启后仍可审阅。
- **Changes** 分开列出 Git 基线到工作树的文件变化、工作树之外的本地发现。Inspector 显示对象前后差异、来源、场景、证据、依赖及受影响测试。支持选择部分变更、单独裁决冲突或下线、放弃待审项。
- **应用到项目** 先显示语义和文件 Diff。明确批准后由 Runtime 只写已预览的完整选择。分支、文件、选择或 Overlay 改变时拒绝旧预览，保留用户编辑并提示重新比较。放弃不删除运行证据，写入不自动暂存、提交或推送。
- 审核不是测试验证。Studio 和 CLI 看到同一工作树、同一访问模式下的待审记录；不能用 UI 隐藏替代黑白盒隔离。

### 11.7 Git 与历史

**History** 按页面或路径查看 Commit、分支、Tag 和工作树之间的语义变化，无需 checkout。
两侧均有可比截图才提供视觉对照；否则仍可读定义并解释缺失项。切换分支保留原待审
内容但不自动迁移。不同 worktree 的地图、队列与未审记录隔离，设备租约仍跨工作树互斥。

白盒任务可用 Git Diff 结合源码依赖推荐受影响页面、路径和测试；黑盒只使用获准的地图
与本次运行证据。影响分析不能证明运行行为，也不能代替回归。未使用 Git 的项目仍可
发现、增量校准、审核、写入和重建；只禁用缺少依据的历史及 Git 影响功能。

## 12. 测试用例管理与执行

### 12.1 文件是事实来源

测试用例仍然使用当前模式，以 TypeScript 文件保存到项目下的 `.fliwright`：

```text
.fliwright/
├── tests/              # *.test.ts
├── scripts/            # *.script.ts
├── flows/              # Flow 定义
├── scenarios/          # TestScenario
├── personas/           # Persona
├── explorations/       # 探索任务和可审查结果
├── findings/           # 问题发现
├── app-map/            # 经审核的页面、状态、交互、转移与标注 JSON 分片
├── mocks/              # API / WebSocket Mock
├── forms/              # 表单规则
├── recordings/         # 录制元数据
└── snapshots/          # 选择器和自愈元数据
```

Studio 不维护一份替代项目文件的测试数据库。创建或修改可共享资产时应：

- 先展示待修改文件和 Diff，批准后才写入项目文件。
- 使用稳定分片和确定性序列化，语义未变不重写；日常观察不更新 Git 中的计数、时间或索引。
- 保留稳定 ID、版本字段和项目相对路径。
- 支持 Git 版本管理和团队共享。
- 不写入 VM URL、设备私有配置、凭据或真实用户数据。

### 12.2 测试组织

支持业务视图、文件视图和列表视图。测试集支持固定集合和动态筛选集合。
测试元数据是可选的，不要求现有测试全部重写。

### 12.3 本地运行

快速运行使用当前项目运行配置；自定义运行允许选择：

- 本地设备或设备组。
- 矩阵、分片或独立运行。
- Scenario 和 App 启动配置。
- 失败重试、超时和并发上限。
- 截图、录制和失败后保留 App 策略。

多设备运行显示结果矩阵、实时步骤、设备画面、日志、网络请求和截图。

## 13. Cloud

### 13.1 Cloud 的唯一职责

Cloud 在项目版本中拉取最新测试代码并运行回归：

```text
Cloud Test Plan
  ↓
项目 Commit / Build
  ↓
Cloud Worker Checkout
  ↓
准备 App 和依赖
  ↓
运行项目中的 Vitest 测试
  ↓
生成 Cloud 报告
```

Cloud 不主动探索 App，不读取 App Map，不上传 App Map，也不因地图出现新路径
而自动修改测试计划。

### 13.2 Studio Cloud 工作区

Studio 作为 Cloud 的桌面客户端，展示：

- 项目、分支、Build 和测试计划。
- 当前运行、队列位置和 Worker 容量。
- 测试结果矩阵、失败阶段、截图、日志和工件。
- 发起、取消、重试和失败本地复现。

Cloud 失败转本地复现是用户主动操作：Studio 读取 Cloud 运行使用的测试源、
Commit、Build 和运行参数，在本地新建任务。只有这次本地执行产生的 Trace 才
可能进入本地 App Map。

## 14. 运行记录与证据

本地运行、探索和 Agent 任务都需要结构化证据：

- 截图和长截图。
- Widget / Semantics 快照。
- 操作和页面时间线。
- 网络请求和 Mock 命中。
- Flutter 日志。
- Scenario 和环境摘要。
- Agent 决策摘要。

探索轨迹只展示可审计的决策摘要和证据，不展示或保存完整模型思维过程。

完整运行日志、视频和大量截图继续遵循现有 runs/artifacts 存储约定；项目目录
中的 `.fliwright` 只保存可复用定义和必要的可审查摘要。未审变化、审核记录及派生索引留在本机。

## 15. 性能目标

以下是第一版的工程目标，需通过原型和实测验证：

| 指标 | 目标 |
|---|---:|
| 空闲菜单栏 / 后台运行 | ≤ 50 MiB |
| Studio 打开但无设备预览 | ≤ 200 MiB |
| 4 台设备预览额外内存 | ≤ 200 MiB |
| 当前操作设备帧率 | 稳定 30 fps，争取 60 fps |
| 非焦点设备帧率 | 5–15 fps |
| 不可见设备预览 | 静态或暂停 |
| 点击到画面反馈 | 目标 ≤ 100 ms |

设备模拟器自身内存、Flutter App 和构建工具单独统计，不与 Studio 预览开销混淆。

## 16. 技术架构

### 16.1 第一版技术选型

macOS 第一版确定采用：

- **SwiftUI**：应用界面、导航、项目窗口、设置、表格、Inspector、浮层和菜单内容。
- **AppKit**：自定义窗口、多窗口管理、菜单栏常驻、输入法和键盘事件、原生拖放、
  `NSView` 容器、模拟器显示 surface 和轻量代码编辑器。
- **Metal**：模拟器画面渲染、App Map 无限画布、节点和路径、截图纹理、选择框、
  缩略图和高频覆盖层。
- **Studio Host**：使用本机 Node.js，适配本地 IPC、共享 Runtime 和独立 Cloud 客户端。
- **跨平台 Runtime**：TypeScript / Node.js 复用 Core、Devices、Native 与 Vitest；
  Dart Bridge 采集运行时证据，Dart Analyzer 按白盒授权提供静态候选。

不采用 Tauri 作为第一版主框架，也不使用纯 SwiftUI `Canvas` 承担设备画面和 App Map。
原因是 WebView 会引入额外的画面合成、坐标转换和输入转发；App Map 的缩放、平移、
节点布局和大规模纹理渲染也不应受 WebView 主线程约束。

GPUI 暂不作为第一版实现框架。它适合高性能跨平台 UI，但目前仍是围绕 Zed 演进的
pre-1.0 Rust 框架，会增加 AppKit 集成、文本编辑器、输入法、辅助功能和窗口管理风险。
如果后续明确支持 Windows / Linux，或 App Map 成为整个应用的主要交互表面，再通过
独立技术原型评估 GPUI。

### 16.2 分层架构

```text
Studio UI
│
├── SwiftUI Application Shell
│   ├── Project Window
│   ├── Explore Workspace
│   ├── Tests Workspace
│   ├── Cloud Workspace
│   ├── Agent Workspace
│   └── Settings
│
├── AppKit Native Surface Layer
│   ├── Device Preview View
│   ├── Device Popout Window
│   ├── App Map Metal View
│   └── Lightweight Code Editor
│
├── Metal Rendering Engine
│   ├── Simulator Frames
│   ├── App Map Nodes and Edges
│   ├── Paths and Overlays
│   └── Selection and Hit Testing
│
├── Swift Runtime Coordinator
│   ├── Process Supervisor
│   ├── Permission Manager
│   ├── Device Window Manager
│   └── IPC Client
│
└── IPC → Studio Host ────┬── Cloud Client（独立回归管理）
                         └── 共享 Runtime ← Fliwright CLI / CI / Agent
                             ├── 项目、设备会话、任务与工件
                             ├── 交互发现、探索调度、Agent Gateway
                             ├── App Map、路径与覆盖
                             └── 现有测试执行链路、Core / Native / Bridge
```

### 16.3 Swift 与 Node 的边界

Swift Runtime Coordinator 负责桌面生命周期、系统权限、授权交互、窗口和原生设备
surface；SwiftUI 经 Coordinator 提交意图、展示结果。运行授权由共享 Runtime 校验，
Swift 和 Host 均不另写页面识别、调度、覆盖算法或测试判定。Studio 的 IPC 不是 CLI
启动或执行的前置条件。

通信约定：

- 使用本地 Unix domain socket。
- 控制和状态消息使用 JSON-RPC；高频事件可以使用 MessagePack。
- 长任务按能力支持暂停、恢复和取消。按 `seq` 去重，漏事件或重连先取快照；执行上下文丢失时提示中断，不重试未确认动作。
- 截图、视频、Widget 快照和大型日志通过文件引用或共享内存传递。
- 不把视频帧编码成 Base64，不让实时画面经过 JSON 或 WebView。
- 每个任务具有独立的 `projectId`、`taskId`、`runId` 和生命周期状态。

### 16.4 设备显示和输入

设备画面在 AppKit `NSView` 容器中接入，并由 Metal 或 IOSurface / Core Animation
路径渲染。该层负责：

- iOS Simulator 和 Android Emulator 画面接入。
- Retina scale 和坐标映射。
- 鼠标、触控板、键盘和输入法事件。
- 多显示器、全屏、置顶和独立窗口。
- 画面暂停、恢复、动态帧率和缩略图降级。

模拟器画面和测试执行相互解耦。停止预览不停止测试，暂停预览不释放设备租约。

### 16.5 App Map 渲染

共享 Runtime 管理 App Map 领域数据和文件索引，Studio Host 转发投影，原生客户端
计算布局并以独立 Metal View 渲染：

```text
App Map Domain Model
        ↓
Layout Engine
        ↓
Visible Scene
        ↓
Metal Renderer
```

Metal View 使用 `MTKView` 或 `CAMetalLayer`，通过 SwiftUI `NSViewRepresentable`
承载。实现要求包括：

- 视口裁剪和纹理缓存。
- 节点与边的 GPU instancing。
- R-tree 或 quadtree 空间索引。
- 后台线程布局计算。
- 缩放、平移、框选、路径高亮和命中测试。
- 页面截图作为纹理，不为每个节点创建一个 SwiftUI View。

App Map 渲染测试使用固定节点、固定视口和固定纹理做 golden image 测试；不把
Studio 窗口截图当作被测 Flutter App 的视觉对比依据。

### 16.6 本地持久化

项目资产的事实来源仍然是项目目录下的 `.fliwright/` 文件。客户端可以使用
SQLite + GRDB.swift 保存本机缓存和索引，例如：

- 最近打开项目和窗口布局。
- App Map 文件索引和快速搜索缓存。
- 最近任务标识、最后收到的事件序号和展示快照；实际队列与租约只由执行会话管理。
- 设备能力缓存和环境检测缓存。

SQLite 不是测试、Persona、Scenario、Flow、探索结果或 App Map 的权威来源。共享
Runtime 在仓库外持久保存 Discovery Overlay 与审核记录，不随展示缓存清理。清缓存后
从工作树、可用证据与本地审核记录重建投影，不修改项目文件。换机后仅凭 Git 可读
已审定义，不声称恢复未共享的 Overlay、截图和本机验证。

### 16.7 编辑器

轻量代码编辑器基于 `NSTextView` / `NSTextViewRepresentable`，支持 TypeScript
语法高亮、搜索、简单修改、保存和行定位。Tree-sitter TypeScript grammar 提供
结构识别，Node Runtime Host 按需提供 TypeScript diagnostics。完整补全、重构、
调试和大型工程导航通过 VS Code 完成。

### 16.8 Agent 集成

Agent 通过 Node Agent Gateway 接入现有 Fliwright CLI workflows、MCP tools 和
项目本地 Agent Memory。Studio UI 只负责任务创建、权限确认、进度、证据和文件
Diff；Agent 通过共享执行能力提交建议或授权请求，不直接控制探索中的设备。

## 17. 分阶段路线

以下版本是 Studio 集成节奏，不是平台能力的开发前置。按[专项 TODO](../plans/2026-12-13-studio-interaction-discovery-engine-todos.md)
先交付无头发现 P2、地图 P4、Robot P5，再分别接入对应原生体验。白盒和模型策略
在 P7、P8 通过 CLI 验收后按能力开放；未开放时明确说明原因。地图的稳定身份、版本、
增量校准、Overlay 和审核写入从 P0 定义并用固定样例验证，不推迟到版本对比界面。

### V0.1：独立运行基础

- macOS 项目窗口。
- 环境检查和安装引导。
- 设备发现、启动和 App 连接。
- 检测本机 Node.js 环境，提示缺失或不支持的版本。
- 单条 Vitest 本地运行。
- 基础设备画面预览。

### V0.2：多设备和 Agent 接入

- 设备组和多设备本地运行。
- 测试目录、测试集和运行记录。
- Agent 侧栏和自然语言设备操作。
- Persona 文件和 Scenario 组合。
- 接入已通过 CLI 验收的 Robot 任务、预算、权限和任务控制。

### V0.3：探索和 App Map

- 统一 Trace 记录。
- 基础 App Map 页面层、按需热区与探索事件更新。
- 接入 P4 已验收的本机增量、Changes、选择性审核写入与冲突提示。
- 页面状态展开和证据查看。
- 问题发现和人工审核。
- 探索路径生成候选 Flow / 测试草稿。

### V0.4：Cloud 桌面管理

- Cloud 项目、测试计划、Build、Worker 和运行状态。
- Cloud 报告和执行工件。
- Cloud 失败本地复现。

### V0.5：完整工作台

- 多 Persona 并行探索。
- App Map 历史视图、Git 语义差异、可用时的视觉对照和分版本覆盖分析。
- Flow 编辑和测试生成验证闭环。
- 失败分析、项目记忆和更多 Agent Profile。

## 18. 成功标准

### 平台与原生客户端一致性

- 未安装 Studio、未启动 Studio Host 时，CLI 能对固定 Flutter 样例只读发现、运行黑盒 Robot、重放已知路径、生成候选并通过项目 Vitest 独立验证。
- 断开设备后可用本地记录通过 CLI 重建地图、复核覆盖与证据。相同输入经 Studio 查看时，目标、阻塞原因、转移、覆盖和测试结果一致。
- 同一任务从另一客户端查询或控制不会重复执行；关闭预览不改变任务状态，重连不盲目重试。

### 首次使用

- 用户无需打开 VS Code 即可完成环境检查、设备启动和第一个本地测试。
- 缺失依赖有明确安装路径和失败恢复信息。

### 日常测试

- 用户可以在一个窗口中找到测试、选择设备并运行。
- 多设备运行不要求为每台设备手动维护独立终端。
- 失败结果能定位到截图、Widget 快照、日志和源文件。

### AI 探索

- 用户可以用自然语言创建探索任务。
- 每一步操作都有设备、轨迹和证据。
- 疑似问题可以人工审核，不会自动伪装成确定性测试失败。
- 探索结果可以生成可审查的项目文件。

### 团队协作

- 测试、Scenario、Persona、Flow、探索定义和已审地图可通过 Git 共享。
- 一次 UI 改版、新入口和条件性缺席能分别复核；连续运行后项目地图和暂存区不变。只批准新入口时，原有编辑和其他待审项保留。
- 在两个工作树并行探索或切换分支，旧预览和迟到回复不会污染当前项目。没有 Git 也能完成本地审核闭环。
- Cloud 可以基于项目代码版本独立执行固定回归测试。
- Studio 不要求团队共享本机数据库或临时运行状态。

## 19. 主要风险

- iOS Simulator 画面捕获和输入控制依赖 macOS / Xcode 版本，需单独做原型验证。
- Android Emulator gRPC 等接口的版本兼容性需要持续验证。
- 多设备内嵌预览可能带来 GPU、内存和 IPC 压力。
- AI 探索可能产生误报，必须依赖证据、重现和人工审核。
- App Map 页面合并错误会污染后续探索，因此需要保留未知和待确认状态。
- 项目配置和依赖安装可以执行任意代码，必须有项目信任和授权流程。
- 自动生成的测试不能直接成为 Cloud 回归测试，必须经过本地确定性验证。

## 20. 已确认的技术决策

- macOS 第一版采用 **SwiftUI + AppKit + Metal**。
- 不采用 Tauri WebView 作为第一版主框架。
- 不使用纯 SwiftUI `Canvas` 承担模拟器画面和 App Map。
- CLI First：跨平台 Runtime 独立于客户端，Studio Host 是常驻适配层，不为每个动作启动 CLI。
- Swift 与 Node 通过 Unix domain socket 上的结构化 IPC 通信。
- 大型画面、视频和快照通过文件引用或共享内存传递，不经过 Base64 JSON。
- App Map 使用独立 Metal Renderer，不为每个地图节点创建 SwiftUI View。
- 项目测试资产、Persona、Scenario、Flow、探索定义和已审地图以 `.fliwright/`
  文件为事实来源。Git 管理定义历史，Runtime 管理本机 Overlay，Studio 只缓存展示数据。
- GPUI 不进入第一版实现，未来跨平台需求明确后再通过独立原型评估。

## 21. 仍待定决策

- iOS 画面和输入最终采用哪些公开 API 与 Xcode 版本适配策略。
- Android Emulator 画面和输入的稳定协议，以及真机是否采用 scrcpy 类方案。
- 项目依赖安装是否允许 Studio 代执行，或只提供分步引导。
- Persona、探索结果和 App Map 的 JSON schema 是否先独立发布为稳定公共格式。
- AI Provider、模型选择和账号凭据的统一管理方式。

## 22. 产品结论

Fliwright Studio 不是一个更大的 VS Code 插件，也不是一个只展示测试报告的
桌面壳。它是一个项目级 Flutter 测试工作台：

- 用设备和 Runtime 解决本地测试的摩擦。
- 用 Robot 和 Persona 探索未知行为，按需请求 Agent 建议。
- 用 App Map 组织本地应用行为证据。
- 用文件形式的 Fliwright 资产支持版本管理和团队协作。
- 用 Vitest 固化和验证确定性测试。
- 用 Cloud 回归项目中已经固定的测试代码。

这几个边界共同保证了产品既保持 AI Native，又不会牺牲测试的可重复性、可审查性
和团队协作能力。
