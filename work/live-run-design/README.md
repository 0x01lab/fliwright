# Fliwright Run Viewer · 设计稿

状态：设计评审中（先不实现）。交互稿见 [run-viewer.html](./run-viewer.html)，可切换 **运行中 / 卡住 / 已结束 / 对比**，以及宽屏/窄屏、深色/浅色。

> 本稿取代早先的“独立实时运行面板”。按评审反馈，**实时与复盘合并为同一个 Trace Viewer**：运行中与运行结束只是同一视图的两种状态，不再另开面板，也不再有“查看完整 Trace”的交接动作。**App 与 Web 的 Parity 报告也不是第二个页面**：它作为同一视图里的一层数据展开，详见 §7。

## 0. 结论

- 不新增“Fliwright 实时运行”面板，也不新增第二个 webview bundle。
- 复用现有 `ViewerPanel`（Trace Viewer），把它作为唯一的 **Fliwright Run Viewer**。
- 运行开始时，同一个面板进入 **live** 状态：时间轴右边界随 now 增长，running 条向右延伸，画面随证据更新，日志实时追加。
- 运行结束（或选中的用例结束）时，面板原地切换为 **replay** 状态：时间轴固定、出现播放头，播放、步骤、截图、日志全部可用。
- 不关闭、不重开、不跳转；选中节点、滚动位置、Tab、缩放、筛选全部保留。
- 运行中也可以选中一个**已结束**的用例，在同一面板里回放；ribbon 会提示“此用例已结束”，并提供“回到运行中”。这是“一个视图”最直接的体现。
- **Parity 报告不另开页面**：`run.parity` 存在时，同一个 Run Viewer 增加 parity strip、左栏检查点/字段，以及下方两端逐行对齐的运行信息；时间轴仍是原来的执行时间轴，可折叠。不再保留 `Trace / Parity` 模式切换。

## 1. 要解决的问题

现在从 Tests 树运行用例时，只能看到 `running` 图标：

- 不知道当前跑到第几个步骤；
- 卡住时无法判断停在哪个动作；
- 只能等结束后再打开 Trace Viewer 复盘，而且打开的是另一个视图，上下文全丢。

目标：

1. 运行中随时回答“现在在做什么、已经多久、是否卡住”。
2. 卡住时直接给出卡住的节点、无进展时长和最后一条日志。
3. 结束后不换视图，直接在同一面板回放；选择、滚动、Tab 不丢。

非目标：替换 Tests 树、替代 Trace Viewer、运行中修改测试、把 Cloud 的 worker 阶段视图搬进来。

## 2. 状态模型：一个视图，多种数据状态

```
run:      queued → starting → running → passed / failed / interrupted
                                 │
                                 └─ stalled（派生 UI 状态，不是运行状态）

selected test:  queued / running / passed / failed / skipped
```

面板的显示模式由**选中用例**决定，而不是由整个 run 决定：

| 选中的用例 | 面板状态 | 时间轴 | 播放控件 |
| --- | --- | --- | --- |
| 正在运行 | live | 右边界 = now，随运行增长 | 禁用，提示“运行结束后可回放” |
| 已结束 | replay | 固定范围，显示播放头 | 启用 |
| 等待 / 跳过 | empty | 空状态 | 禁用 |

因此，一个 run 仍在运行时，用户可以点开已完成的失败用例查看错误，再点“回到运行中”继续看 live。面板不闪、不重载。

`stalled` 只是根据“最近进展时间”派生的提示，不改变 `running` 状态，也不会自动停止。

**Parity 不是第三种布局，而是 replay 数据上的一层**：带 `ParityReport` 的运行结束后，同一个面板在 live strip 的位置显示 parity strip，左栏增加检查点/字段，下方改为 Web / App 两列逐行对齐的运行信息；时间轴可以折叠。选中检查点/字段时两列展示该检查点的两端证据，选中动作时两列展示该动作的截图与耗时，不退回单栏。运行中报告尚未落盘时仍是 live trace；报告写完后原地出现对比层，不重新打开面板。交互稿里的“对比”状态只是加载了一份带 parity 数据的运行，真实插件没有这个切换。

## 3. 入口与形态

- **复用现有 Trace Viewer 编辑器面板**，标题改为 `Fliwright Run Viewer`。
- 运行开始时打开或复用该面板，`preserveFocus`，不抢焦点。
- 已打开时切换到新 run，不新开第二个 tab。
- 命令沿用现有入口：Tests 视图运行、状态栏、`Fliwright: Open Last Run`；不需要新的 `Open Live Run` 命令。
- 结束后面板保留最终状态，不自动关闭。
- 运行中关闭面板不会停止运行；再次打开该 run 时，如果仍在运行就回到 live，否则直接 replay。
- 单个测试运行和整个工作区运行使用同一个面板；多测试时左栏出现用例列表。

## 4. 布局

沿用现有 Viewer 的三段结构，只增加一条 live strip 和左栏的用例区：

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ● 运行中  提交订单后展示成功页  tests/checkout.test.ts  00:06.5              │
│ 3 通过  1 失败  1 运行中  1 等待   实时 · 更新于 0.4s 前        [停止运行]   │
├──────────────────────────────────────────────────────────────────────────────┤
│ ● 当前  点击「提交订单」  action  已运行 2.5s  最近进展 0.5s  节点 10/12     │
│                                                          日志  源码           │
├────────────────────┬─────────────────────────────────────────────────────────┤
│ 用例 6      跟随 ✓ │ 执行时间轴  12 个节点 · 3 帧 · 随运行增长  范围 0–6.9s [LIVE]│
│ 运行中 1           │ 0.0s        1.7s        3.4s        5.2s        6.9s     │
│ ● 提交订单… 0.5s   │  ▇▇▇  ▇▇▇▇  ▇▇  ▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇  ▇▇▇▇▇▇▇▇▇▇▇▇▇       │
│ 已完成 4           │        [3.9s]  [4.4s]                    [6.4s]        │
│ ✓ 记住上次账号 4.2s│ ‹ ▶ › 1×   通过 失败 运行中          − 100% +  仅失败帧   │
│ ✓ 修改商品数量 2.8s│─────────────────────────────────────────────────────────┤
│ ✗ 错误密码提示 5.1s│ 点击「提交订单」                     │ 详情 日志 UI 树  │
│ ✗ 错误密码提示 5.1s│                                       │ 点击「提交订单」│
│ ✓ 输入关键词… 1.9s │        [实时画面 / 截图]              │ action · 运行中 │
│ 等待中 1           │                                       │ 开始 4.4s       │
│ ○ 退出登录… 未执行 │                                       │ 结束/耗时 6.5s  │
│ ─────────────────  │                                       │ 路由 /checkout  │
│ 步骤 12     Timeline│                                      │ 产物、元数据…   │
│  ▾ 结算流程        │                                       │                 │
│    ✓ 打开结算页    │                                       │                 │
│    ✓ 点击「去结算」│                                       │                 │
│    ✓ 填写收货信息  │                                       │                 │
│    ✓ 点击「提交…」 │                                       │                 │
│    ○ 等待成功页    │                                       │                 │
└────────────────────┴─────────────────────────────────────────────────────────┘
```

- **顶部栏**：沿用现有 `RunStatusBar`，增加 live 新鲜度和“停止运行”；结束后换成“生成报告”。
- **live strip**：34px 高的一条状态带，三种内容（当前节点 / 卡住 / 已结束），位置固定，结束时原地换内容，不产生布局跳动。
- **左栏**：多测试运行时，上方是用例列表（运行中 / 已完成 / 等待中），下方是选中用例的步骤树；单测试时隐藏用例区，退化为现有 StepsPane。用例区高度可调（沿用 Viewer 的 resizable 分栏），用例多时滚动。
- **中栏**：上方 `ExecutionTimeline`（默认 36%，最高 300px），下方 `Viewport + DetailTabs`。时间轴只沿时间方向增长，面板高度固定；拖动分界也有上限。
- **右栏**：现有的详情 / 日志 / UI 树 / 错误 Tab；窄于 860px 时移到画面下方，而不是压缩三栏。
- **Parity 运行时**：三段结构不变；live strip 换成 parity strip，左栏增加检查点/字段，时间轴可折叠。下方改为 **Web / App 两列逐行对齐的运行信息**，两列共享一个滚动容器；选中检查点/字段时展示两端的截图、步骤、字段、输入、就绪和日志，选中动作时两列展示该动作的截图与耗时。详见 §7。

### 4.1 时间轴高度与控制条

- 时间轴**不会纵向长高**：运行中增长的是横向时间范围（右边界 = now），节点多时在轨道内部滚动/压缩 lane，而不是把面板越撑越高。
- 面板高度：默认 36%，最小 245px，**最高 300px**；拖动分界同样封顶。780px 高的面板下，下方画面 + 详情仍保留约 450px，不会因为时间轴变高而丢失信息量。
- 顶部只保留：标题、节点/帧数、范围、LIVE/回放状态。
- 播放/步进/速度、图例、缩放、截图模式全部放到**时间轴底部的工具条**，紧贴截图帧；顶部保持稳定，操作区靠近时间轴本身，符合视频时间轴的习惯，也不会在 live 时挤占下方。

## 5. 运行中与结束后的差异（逐区域）

| 区域 | 运行中 | 结束后 / 选中的用例已结束 |
| --- | --- | --- |
| 顶部状态 | 运行中 / 可能卡住；停止运行 | 通过 / 失败 / 中断；生成报告 |
| live strip | 当前节点、已运行、最近进展、节点序号 | 结束摘要、失败原因、跳到失败节点 |
| 时间轴 | 右边界增长、running 条延伸、无播放头 | 固定范围、播放头、播放/步进/速度可用 |
| 画面 | 最新截图，“更新于 0.4s 前”；卡住时“8.4s 未更新” | 可逐帧/播放查看，操作前/操作后、全屏 |
| 步骤 | running 节点高亮，跟随运行；可折叠 | 全部可交互，选中即定位证据 |
| 用例列表 | 运行中的用例显示当前节点和最近进展 | 最终耗时 / 失败标记；可继续切换 |
| 详情 | 当前节点、产物、日志实时追加 | 同一组 Tab，最终证据完整 |

关键：**所有区域都在原位置切换内容**。没有单独的“结束页”，也没有“打开另一个视图”的按钮。

## 6. 关键设计

### 6.1 live strip：回答“卡在哪”

同一条 34px 状态带，三种状态：

- **运行中**：`当前 · 点击「提交订单」`，带节点类型、已运行时长、最近进展时长、节点序号，右侧“日志 / 源码”。
- **卡住**：黄色底（不是描边、不是左侧竖条），`可能卡在这里` + 节点标题 + `8.4s 无新进展` + 最后一条日志摘要，右侧“查看日志 / 打开源码 / 停止运行”。
- **已结束**：`运行结束` / `此用例已结束`，显示耗时、节点数、失败原因；失败时提供“跳到失败节点”；如果整个 run 仍在进行，提供“回到运行中”。

选择“条带”而不是独立 Now 卡：卡在结束时会消失，造成用户所说的割裂；条带只换内容，位置和高度不变。

### 6.2 时间轴：同一个组件，两种数据

复用现有 `ExecutionTimeline`，增加一个 `live` 输入：

- live：`endedAt` 取 now，running 条末端向右生长，顶部右侧显示 `LIVE`，底部播放控件禁用；截图帧随采集出现。
- replay：范围固定，出现播放头，底部工具条的播放 / 步进 / 速度 / 缩放 / 截图模式全部沿用现有能力。
- 选中用例从 running 变为 finished 时，只切换 `live=false`，不重新挂载组件；缩放、滚动、选中不变。
- 高度固定：默认 36%，最高 300px；live 只改变横向范围，不改变面板高度；节点多时轨道内部滚动。
- 控制条固定在时间轴底部，紧贴截图帧；顶部只保留标题、范围与状态，避免控制区随 live 时长变化而抢占下方空间。
- 条末端保留 2px 呼吸指示；`prefers-reduced-motion` 下关闭。

### 6.3 画面：实时与回放共用同一个 Viewport

- live：显示选中节点（默认跟随运行节点）的最新截图，脚注 `实时画面 · 更新于 0.4s 前`；卡住时改为 `8.4s 未更新`。
- replay：现有 Viewport 的逐帧、操作前/操作后、全屏能力不变。
- 没有截图时显示“等待执行，暂无画面”，不弹新面板。

### 6.4 步骤与用例

- 步骤树沿用现有 StepsPane 的状态点、类型、标题、耗时、折叠；running 节点行使用中性 teal 选中底，失败行浅红底。
- 用例列表是统一视图新增的唯一结构：运行中置顶，其次已完成、等待中；运行中行的第二行显示当前节点，而不是文件路径；右侧显示最近进展。
- “跟随”开启时，选中运行中的用例；用户手动点其他用例后自动关闭跟随，避免抢选择。
- 点击已结束用例 → 该用例进入 replay，run 仍保持 live；点击“回到运行中”回到 running 用例。
- 重试时按 `attempt-0/1/…` 行展示，默认选中最新 attempt。

### 6.5 详情

- 沿用现有 Tab：详情 / 日志 / UI 树 / 错误（错误只在选中用例失败时出现）。
- live 时日志实时追加，详情显示当前节点；replay 时显示最终证据。
- 截图只在 Viewport 展示，详情里不重复放一张大图。

## 7. Parity 对比：同一个 Run Viewer 的对比层

### 7.1 结论

不保留独立的 Parity 页面，也不增加 `Trace / Parity` 模式切换。`ParityReport` 是同一个 Run Viewer 的一层数据：

- 有 `parity-report.json` 时，顶部状态栏显示对比聚合状态；live strip 的位置换成 **parity strip**。
- 左栏在步骤树里增加 **检查点 / 字段** 两级，对应 timeline 已有的 `Parity: <checkpointId>` assertion 节点。
- 下方是 **Web · Reference / App · Candidate 两列**，逐行对齐：同一截图行、同一步骤、同一字段、同一就绪检查、同一日志行都在同一高度；两列共享一个滚动容器，不各自滚动。
- 每列是一份完整的“该端运行信息”：目标、状态/耗时、截图、步骤、检查点观测、输入、就绪、日志。字段的共享判定（expected/comparison/assertions/code）单独占一行，横跨两列，只出现一次。
- 时间轴仍是原来的执行时间轴，不换成第二套时间轴；Parity 下可以折叠，把高度让给两端运行信息。检查点的顺序导航由 parity strip 和左栏负责。

交互稿里的“对比”按钮只是加载一份带 `ParityReport` 的运行数据；真实插件没有这个模式，`run.parity` 存在时对比层自动出现。运行中报告尚未写出时，面板仍是 live trace；报告落盘后原地增加对比层。字段/状态的语义与优先级以 [Parity 设计说明](../../docs/superpowers/specs/2026-12-10-parity-testing-design.md) 为准。

### 7.2 为什么不是第二个页面

现有 `ParityView` 把整个面板替换成“检查点下拉 + 两张截图 + 字段表”，用户失去时间轴、步骤树和选中上下文；而 runner 已经在 attempt timeline 里记录了 `Parity: <checkpointId>` 节点（带 `metadata.fields` 和两侧截图）。报告只是把这些节点展开成字段、输入、就绪和环境证据。因此正确的做法是**在现有节点上展开**，而不是再造一个视图。

### 7.3 布局

Parity 下，时间轴可以折叠；下方是两端各一列、逐行对齐的运行信息。

```
┌ 对比失败  现货限价单 · App vs Web  00:12.4  1 通过 1 差异 1 未判定  Parity 报告 · 6 字段 ┐
├ 首个差异 calculation / fee   6 字段 · 3 通过 · 2 差异 · 1 未判定   [仅看差异] [跳到首个差异] ┤
│ ● default-price 1 字段   ● calculation 4 字段   ● validation 1 字段                       │
├ 检查点 3 [检查点|全部] ┬ 执行时间轴 7 节点 · 3 检查点                      [已折叠 ⌄]     ┤
│ ✓ default-price 1 字段 │ ───────────── 压缩轨道：所有节点按时间排列，无标签 ───────────── │
│ × calculation 4 字段   ├──────────────────────────┬──────────────────────────┤
│   × fee 0.95 ≠ 0.9     │ Web · Reference  本端通过 11.2s │ App · Candidate 本端通过 12.4s │
│   × total ...          │ playwright · Chromium 141 │ flutter · Flutter 3.35 · iOS 18.1 │
│ > ! validation 1 字段  │ [Web 截图]                │ [App 截图]                │
│                        │ 本次运行  耗时/就绪/清理/字段 │ 本次运行  耗时/就绪/清理/字段 │
│                        │ 步骤   打开 900ms · 填 1.4s | 步骤   打开 1.4s · 填 1.9s  │
│                        │ 检查点 fee 0.95 · total ... | 检查点 fee 0.90 · total ...  │
│                        │ 判定 fee  期望 0.95  比较 MISMATCH  断言 PASS（跨两列）    │
│                        │ 输入 revision/stable/values | 输入 revision/stable/values  │
│                        │ 就绪 open-trade 820ms      | 就绪 open-trade 1.5s        │
│                        │ 日志 [web] navigate ...    | 日志 [app] launch ...        │
└────────────────────────┴──────────────────────────┴──────────────────────────┘
```

- **时间轴折叠**：头部右侧一个折叠按钮。折叠后只保留头部摘要 + 一条压缩轨道（所有节点按时间排列，保留状态色和选中高亮，不显示标签），检查点导航交给 parity strip 的 tick 和左栏。默认在 Parity 下折叠；trace 模式不受影响。展开后恢复完整时间轴（仍受 300px 上限约束）。
- **两列对齐**：两列共享**一个**滚动容器。每一行是一个 `Web | App` 的 pair，同一行放同一类数据，因此同一字段、同一步骤、同一 readiness 检查始终左右齐平；行高取两侧较高者，较短一侧留白，不出现两列各自滚动。两端身份（label、状态、build、runtime）放在 sticky 头部，滚动时保持可见。
- **每列内容**（从上到下）：
  - 头部：`Web · Reference` / `App · Candidate`，本端运行状态（本端通过 / 失败 / 未完成）、本端耗时。
  - 目标：kind、build、runtime、target issue（有则加 chip）。
  - 截图：该端当前检查点/动作的截图；Web 用浏览器形态，App 用手机形态。截图行有固定最小高度，保证两侧 caption 和后续行对齐。
  - 本次运行：耗时、就绪、清理、字段数（动作选中时为日志行数）四个小格。
  - 步骤：同一脚本的动作，各自显示该端的耗时；点击任一侧的步骤会同时选中两侧对应行。
  - 检查点：当前检查点的字段，每行显示该端的值 + 观测来源（`web: .fee-row .value` / `app: TradeForm.fee`）；选中字段在两侧同时展开原始值、归一化值和观察时间。
  - 输入：该端的 revision、stable、输入值；输入不一致时两侧都显示“与另一端输入不同：quantity”。
  - 就绪：该端的 readiness 检查、阶段、attempts、elapsed。
  - 日志：该端的 attempt/parity 日志，逐行成对排列；条数不同时较短一侧留空。
- **共享判定行**：选中字段后，在它的一对行下面插入一条横跨两列的判定行：`期望 / 比较 / 断言 / 错误码`。它不属于任何一端，所以只出现一次，避免两列重复。
- **左栏**：`检查点 / 全部` 两个视角。`检查点` 只列检查点和字段（宽屏字段行带归一化值，窄屏退化为状态词）；`全部` 显示脚本/动作/检查点/字段，和原步骤树一致。字段值以两列中的观测行为准。
- **选择**：
  - 选中检查点/字段：两列都定位到该检查点，字段展开与共享判定行同步更新。点击 strip 的 tick、左栏检查点或“跳到首个差异”时，共享滚动容器会滚动到该检查点的字段区（停在 sticky 头部下方），避免选中了但证据在视口外。
  - 选中动作/脚本：两列不消失，改为显示该动作的截图和该端的动作耗时；字段/输入/就绪区换成一行说明“动作不采集字段”，步骤行高亮。这样仍然保持两列结构，而不是退回单栏。
- **仅看差异**：同时过滤左栏和两列的字段行；如果当前选中的字段是 PASS，会自动切到该检查点第一个非 PASS 字段。
- **不再有独立详情 Tab**：原来的 `字段 / 输入 / 就绪 / 环境 / 日志` 被分配到两列（环境信息进入头部 meta），共享判定单独成行。这样同一组证据不会在“列”和“详情”两处重复。
- **时间轴**：不新增第二套时间轴。检查点节点本来就是 timeline 上的 assertion 节点；选中检查点时高亮对应 bar。当前 runner 在 `runParity` 结束后一次性写入这些节点，时间戳会集中在末尾；本稿按检查点实际顺序示意。实现时建议在 checkpoint 完成时记录节点，时间轴才会真正对齐（见 §9）。
- **画面差异**：并排是报告已有的证据；报告没有像素差异图，所以不做 overlay/diff。截图缺失或 target issue 时该侧显示占位与原因，行高不变，不伪造差异。

### 7.4 字段与状态

- 检查点状态由字段聚合，优先级 `ERROR > CANCELLED > MISMATCH > INCONCLUSIVE > PASS`；`ParityReport.status` 是整份报告的聚合。
- 字段同时展示 `status`、`comparison`、`assertions` 和 `code`。`comparison` 是两侧归一化值的比较；`assertions` 是各目标自己的断言。两者都通过才算 PASS；比较失败是 MISMATCH；观测缺失/输入不稳定/输入不一致是 INCONCLUSIVE。
- 字段详情给出 `expected`、每侧的 raw/normalized/source/observedAt 和 errors。raw/normalized/source/observedAt 分别在两列展开；`expected`/`comparison`/`assertions`/`code` 放在跨两列的判定行。首个差异在 strip、左栏和判定行同时标记。
- 输入不一致时，两列的“输入”区都要解释为什么相关字段是 INCONCLUSIVE（显示“与另一端输入不同：quantity”），而不是只显示“未判定”。
- target issue / `openDiagnostics`（browser-launch / connect / context / navigation）放在对应侧头部的目标信息里；该侧截图显示“目标未就绪”占位，不显示空截图，另一列保持原高度。

### 7.5 与现有实现的关系

- 现有 `RunViewerService` / `ParityEvidence` 已经把 `parity-report.json` 校验并放进 `SerializableRun.parity`，展示不需要新协议。
- 现有 `ParityView.tsx` 与 `ViewerMode = 'trace' | 'parity'` 可以退休；`RunStatusBar` 不再需要 mode toggle，`app.tsx` 不再用 parity 替换整个 shell。
- `ViewerState` 增加 `selectedCheckpointId`、`selectedFieldId`、`parityListMode`、`parityDiffOnly`、`timelineCollapsed`；选中检查点时同时更新 timeline 选中节点。Parity 下不再需要 `activeParityTab`。
- 两列共享一个滚动容器；`ViewerState` 只需保存该容器的 `scrollTop`，不需要每列单独保存滚动位置。
- 截图 URL 继续用 `screenshotBaseUrl` + `artifact.path`；报告 artifacts 自带 role/checkpoint，正好按角色取图。
- 每列数据直接来自 `ParityReport`：`targets[role]`、`inputs[cp][role]`、`readiness.filter(role)`、`cleanup[role]`、按 role 标记的日志。输入 diff 由两列的 `inputs[cp]` 对比得出。
- 左栏在报告没有对应 timeline 节点时（evidence-only attempt）从报告合成检查点行；时间轴保持为空/最小，不阻止查看对比。

## 8. 结束时的切换（实现要点）

1. 运行开始：打开或复用 `ViewerPanel`，传入 run 目录，webview 进入 live。
2. 运行中：宿主每 400ms 扫描 attempt 目录，只解析 `mtime + size` 变化的文件；通过同一 `SerializableRun` 结构（增加 `live` / `now` / `idleMs` 字段）推给 webview。
3. 运行结束：停止轮询，补齐 `result.json` / `timeline.json`，发送 `live: false` 的最终 run；webview 原地更新。
4. 选中用例结束但 run 未结束：只把该用例的 `live` 置为 false，其他用例继续更新。
5. 面板关闭：停止该面板的轮询；运行不受影响。重新打开时按 run 当前状态进入 live 或 replay。

不新增协议、不新增 webview bundle、不新增“打开 Trace”动作。

Parity 的切换同样在原地完成：

6. 运行结束：如果 attempt 目录有 `parity-report.json`，最终的 `SerializableRun.parity` 一并发送；webview 在同一个面板增加 parity strip、检查点树和两端对齐的运行信息，不重新挂载、不跳转。
7. 运行中 parity 报告尚未写出：继续显示 live trace，可在 strip 上标注“Parity 运行中”；报告落盘后原地换成 parity strip。
8. 切换检查点：只更新 `selectedCheckpointId` / `selectedFieldId`、时间轴选中节点和两列内容；面板不重建，两列共享的滚动位置和缩放保留。
9. 选择动作/脚本：两列改为该动作的截图和该端的动作耗时，字段/输入/就绪区替换为说明，步骤行高亮；选择检查点/字段：两列展示该检查点的两端观测和共享判定行。两种选择共用同一个面板和同一组选中状态，不切换布局。

## 9. 数据与现有能力映射

已有，不需要新增协议：

- extension 生成 `runId` / `runsRoot`，通过环境变量传给 Vitest。
- attempt 目录：`<runsRoot>/<runId>/tests/<encoded testId>/attempts/attempt-N/`
  - `events.jsonl`：`RunProgressJournal`，节点变化、operation、证据都会追加；用 `recoverRunProgress` 重建实时快照。
  - `result.json`：最终 `RunSessionResult`。
  - `timeline.json`：完整 timeline 快照，作为回退。
  - `logs/events.jsonl`：attempt 日志。
- `onTestProgress`：用例级状态和当前节点，用于补齐 journal 尚未落盘的空档。
- 截图路径转 webview URI，沿用 `ViewerPanel` 的 `localResourceRoots` / `asWebviewUri`。
- `parity-report.json`：`RunViewerService` / `ParityEvidence` 已经读取、校验并放进 `SerializableRun.parity`；对比层展示不需要新协议。
- timeline 里的 `Parity: <checkpointId>` assertion 节点：`createParityTest` 已经写入字段 metadata 和两侧截图，是对比层的天然锚点。

需要新增的部分：

- `ViewerPanel` 增加 live 数据源（轮询 + 取消），但复用现有 HTML / CSP / ready / postMessage 模式与同一个 webview app。
- `SerializableRun` 增加 `live?: { now: number; idleMs: number; phase: 'running' | 'stalled' }`；或者单独一条 `liveRun` 消息，二者选其一。
- `ExecutionTimeline` 增加 `live` 输入；`ViewerState` 增加 `follow` 与 `selectedTestId`（多测试时）。
- 运行结束时复用现有 `LoadedRun`，不改变回放路径。
- `停止运行` 复用 `fliwright.stopTests`。
- 退休 `ViewerMode = 'trace' | 'parity'` 与 `ParityView.tsx`；`RunStatusBar` 去掉 mode toggle，`app.tsx` 不再用 parity 替换整个 shell。
- `ViewerState` 增加 `selectedCheckpointId` / `selectedFieldId` / `parityListMode` / `parityDiffOnly` / `timelineCollapsed`；左栏、strip 和两列共享这组选择与滚动位置。
- 建议 runner 在 checkpoint 完成时记录 `Parity: <checkpointId>` 节点（现在是在 `runParity` 结束后一次性写），这样时间轴和 live parity 才能对齐；这是记录时机调整，不是展示协议变更。

性能边界：

- 只在面板可见且 run 进行中轮询；结束、面板关闭、扩展停用即停止。
- 单 attempt 事件上限 8MB；日志尾部截断并标注。
- 只解析变化的文件；不整目录重读。
- 非本地 `runsRoot` 统一走 `vscode.workspace.fs`。

## 10. 卡住判定

```
idleMs = now - max(attempt 文件 mtime, 最近一次 TestProgress, 最近一次节点变化)
```

- `< 3s`：正常，显示“最近进展 0.4s 前”。
- `3s – threshold`：中性文字，“最近进展 Xs 前”。
- `≥ threshold`：黄色“可能卡在这里”，包含节点标题、无进展时长、最后一条日志。
- 默认阈值 **5s**；建议做成配置，或按用例 timeout 推导。
- 只提示，不判定失败、不自动停止。
- 用例还在排队（未分配 worker）时显示“等待执行”，不进入卡住提示。
- `recording.mode = off`：没有节点事件，只显示用例级进度，并明确提示“记录已关闭”。

## 11. 视觉规则

- 只使用 VS Code 语义 token 与 `pass / fail / warn / info` 状态色；无装饰性彩色描边、状态侧边竖条、组底部色线。
- 状态同时用圆点、文字、图标表达，不只依赖颜色。
- 运行态唯一动效：live 圆点呼吸 + running 条末端呼吸；`prefers-reduced-motion` 下全部关闭。
- 时间数字等宽 + `tabular-nums`，右对齐；中文标签优先。
- 密度沿用现有 Viewer：顶部 34px、按钮 26px、列表行 23px。
- 记忆点只留一个：live strip + 向右生长的 bar 末端；其余区域保持安静。
- Parity 状态沿用同一套语义色：PASS 绿、MISMATCH/ERROR 红、INCONCLUSIVE 黄、CANCELLED 灰；检查点 tick、树行、时间轴 bar、字段 chip 一致。
- 两列必须是同一张“表”：共享一个滚动容器，行高取两侧较高者，不出现各自滚动；列间只用一条 1px 分隔线，不用卡片边框。
- 字段行用文字 + 小状态 chip，不用整块彩色卡片；Web/App 截图的差异用低饱和 tint，不加装饰描边。
- 左栏字段行宽屏显示归一化值，窄屏只显示状态词，保证字段 ID 不被挤掉；值以两列中的观测行为准。
- 时间轴折叠后保留一条压缩轨道（状态色 + 选中高亮，无标签），避免“折叠后完全失去时间上下文”。

## 12. 边界与风险

- **多 worker 并行**：多个用例同时 running；左栏按最近更新排序，选中用例独立 live/replay。
- **重试**：attempt 分行；latest 默认选中；历史 attempt 可回放。
- **取消运行**：状态 interrupted；冻结 live strip；已有 timeline 仍可回放。
- **面板关闭 / 重开**：不影响运行；重开按当前状态进入 live 或 replay。
- **无截图 / 截图滞后**：Viewport 显示“等待画面”，时间轴仍按节点增长。
- **大日志 / 大输出**：截断并标注；不阻塞面板。
- **recording off**：时间轴为空，只展示用例级进度。
- **与 Cloud Worker 时间轴的区别**：Cloud 展示 worker 阶段（拉代码、装依赖、启动 App），这里展示测试脚本内部节点；两者互补，不合并。
- **parity 报告存在但 timeline 没有检查点节点**：左栏从报告合成检查点行；时间轴为空/最小，不阻止查看对比。
- **target issue / open diagnostics**：放在该侧的目标信息（kind/build/runtime 旁）和就绪区，展示阶段、elapsed、documentStatus、requests；截图显示“目标未就绪”占位，不把空截图当证据。
- **截图缺失 / 只有一侧**：两列中对应一侧显示占位和原因，另一侧保持原高度；不做像素 diff，也不推断差异位置。
- **两列内容不等长**：同一 pair 的行高取两侧较高者，较短一侧留白；不出现两列各自滚动或错行。日志按行成对展示，条数不同时较短一侧留空。
- **动作选中**：字段/输入/就绪区替换为“动作不采集字段”的说明，不隐藏两列，也不切换回单栏。
- **CANCELLED / ERROR / cleanup 失败**：strip 与顶部状态用对应色；cleanup 错误放在对应侧的“本次运行”格里；不影响已产生的字段证据回看。
- **多次 attempt**：每次 attempt 一份 parity report；默认最新，历史 attempt 可回放。
- **live parity**：当前报告只在结束时写；运行中显示 live trace，并标注“Parity 运行中”。等 runner 支持 checkpoint 进度事件后，strip 可以实时填充。

## 13. 待确认

1. **自动打开**：总是打开、只在失败/卡住时提示，还是只在从 Tests 视图运行时打开？建议：从 Tests 视图运行且面板未打开时自动打开并 `preserveFocus`；CLI/CI 不打开。
2. **卡住阈值**：固定 5s，还是按用例 timeout / 最近动作类型推导？建议先固定 5s，可配置。
3. **实时截图频率**：每个节点都换图，还是节流？建议节点级、只保留最新一张，轮询节流 400ms。
4. **是否覆盖脚本运行**（`runScript`）：建议先覆盖测试，脚本后续复用同一 timeline 结构。
5. **用例列表位置**：左栏上下分区（当前方案）还是顶部下拉？用例多时建议左栏分区。
6. **像素差异**：报告没有 diff 图；先并排展示，是否要在客户端做 overlay / diff？建议先不做，避免把“视觉差异”误当成报告结论。
7. **`仅看差异` 默认值**：建议默认关；差异多时用户主动过滤。PASS 运行的 strip 保留检查点 tick，但弱化显示。
8. **live parity**：是否值得让 runner 在每个 checkpoint 完成时发进度事件？如果做，strip 和时间轴可以实时填充；建议与 §9 的节点记录时机一起做。
9. **左栏字段值**：宽屏显示归一化值、窄屏显示状态词（当前方案）是否符合预期？如果用户更常看值，可改成两行字段行。
10. **日志对齐方式**：当前两列日志按行序成对（同一位置放各自第 N 行），便于扫读两端信息量；另一种是按时间戳合并成一条时间线。前者紧凑，后者语义更严格但会出现大量半空行。建议先用行序，真实数据里再评估。
11. **两列是否需要在宽屏放大截图**：当前 Web 截图最大 300px、App 124px，保证两侧形态可辨；若用户主要看局部像素，可加每列“全屏”入口，而不是继续放大常驻截图。

## 14. 验收标准（实现后）

- 从运行开始到结束只使用同一个面板；没有第二个面板，没有“查看完整 Trace”按钮。
- 运行开始 1s 内出现首个节点；节点变化 1s 内反映到时间轴、步骤树和 live strip。
- 运行结束切换为回放时，选中节点、左栏滚动、详情 Tab、时间轴缩放全部保留。
- 时间轴高度不超过 300px，控制条位于时间轴底部；下方画面/详情仍占主要高度，不因 live 增长而缩小。
- 人为卡住超过阈值后 1s 内出现黄色提示，包含节点标题、无进展时长、最后一条日志。
- run 仍在运行时，可以切换到一个已结束的用例回放，并可“回到运行中”。
- 带 parity 的运行在同一个 Run Viewer 中显示对比层；没有独立 Parity 页面，也没有 Trace/Parity 模式切换。
- parity strip 显示首个差异、字段计数和检查点 tick（聚合状态在顶部栏）；点击 tick 或左栏检查点会同步时间轴选中节点和两列内容。
- 左栏能切换 `检查点 / 全部`；字段状态正确；宽屏显示归一化值、窄屏显示状态词，字段 ID 不被截断。
- 下方是 Web / App 两列，共享一个滚动容器：截图、步骤、字段、输入、就绪、日志逐行左右对齐；两端身份（label/状态/build/runtime）在滚动时保持可见。
- 每列显示本端状态与耗时、目标、截图、本次运行、步骤耗时、检查点字段值/来源、输入、就绪和日志；输入不一致时两侧都解释 INCONCLUSIVE。
- 选中字段时两列同时展开 raw/normalized/observedAt；共享判定行（期望/比较/断言/错误码）横跨两列，只出现一次。
- 截图缺失、target issue 或日志条数不同时，行高保持不变，较短一侧留白，不出现两列各自滚动。
- 选中动作/脚本时两列保留，显示该动作的截图与各端耗时，字段/输入/就绪区替换为说明；选中检查点/字段时恢复该检查点的两端证据，选择不丢失。
- 时间轴在 Parity 下可折叠；折叠后只保留头部摘要和压缩轨道，`跳到首个差异`、tick 和时间轴选中仍一致。
- `仅看差异` 同时过滤左栏与两列的字段行；当前字段为 PASS 时自动切到首个非 PASS 字段。
- 首个差异在 strip、左栏和共享判定行上一致；`跳到首个差异` 能同时选中检查点、字段和对应时间轴节点。
- 对比层不改变三段结构；时间轴高度仍不超过 300px，控制条仍在底部。
- 1100 / 880 / 760px 三档宽度下不重叠、不横向溢出；深色/浅色、减少动效均正常。
- 1100 / 880 / 760px 三档宽度下不重叠、不横向溢出；深色/浅色、减少动效均正常。
