# iOS 模拟器视觉探索 POC

在 macOS 上使用本地 Fliwright 源码、Xcode 和已配置的 Codex CLI。先在本仓库运行 `pnpm build`。启动带 `fliwright_bridge` 和 `FLIWRIGHT_BUILD_ID` 的 Flutter 测试构建。模拟器采集依赖私有 CoreSimulator API，验证环境为 Xcode 26.6、iOS 26.5。

在目标 Flutter 项目根目录运行。`FLIWRIGHT_ROOT` 指向本仓库，`FLIWRIGHT_VM_SERVICE_URL` 指向当前测试应用，`SIMULATOR_UDID` 和 `APP_BUNDLE_ID` 标识同一个实例。`app.navigation.guest` 是本次 Exio 使用的具名场景。

```bash
node "$FLIWRIGHT_ROOT/packages/fliwright-cli/scripts/vision-explorer/run.mjs" \
  --device "$SIMULATOR_UDID" --app "$APP_BUNDLE_ID" \
  --scenario app.navigation.guest --share-screenshots --steps 5
```

这条命令会应用场景、记录探索证据并分析当前页面。`--share-screenshots` 表示允许发送当前 Flutter 原图和编号图给 Codex。模拟器屏幕流只在本地输出变化事件。

1. 打开输出目录的 `map.html` 核对功能和编号。`map.json` 中的 `pages[].controls[]` 提供本地 `actionId`，`snapshot.pending` 列出等待授权的候选。
2. 对确认可执行的只读入口，在命令末尾逐项追加 `--allow-action <actionId>`。新页面的入口也需要明确授权。`--steps` 范围为 1 到 10，整轮最多滚动一次。返回首页使用当前可见的导航控件。
3. Codex 通过 `priority` 对当前帧的多个只读候选排序。Robot 每次只执行一个动作，复查位置、命中点和动作权限。模型猜测的未绑定功能只写入清单。

## 自主探索调度

在上述命令中加 `--schedule`，指定至少一个 `--allow-action`，使用 `--memory auto` 或 `--memory learn`。例如将已核对的两个入口及其返回动作分别放入环境变量，在目标应用目录运行以下命令。

```bash
node "$FLIWRIGHT_ROOT/packages/fliwright-cli/scripts/vision-explorer/run.mjs" \
  --device "$SIMULATOR_UDID" --app "$APP_BUNDLE_ID" \
  --scenario app.navigation.guest --share-screenshots --schedule --steps 100 \
  --allow-action "$FIRST_ENTRY" --allow-action "$FIRST_RETURN" \
  --allow-action "$SECOND_ENTRY" --allow-action "$SECOND_RETURN"
```

调度器将本轮授权的不同 `actionId` 作为覆盖目标。它只准备一次场景，优先尝试新控件和同页操作，再进入本轮尚未访问的页面。已验证的跳转组成有向图。调度器按最短路径回到仍有待办的分叉点，每次只执行第一跳，重新读取页面和控件。重复使用已验证的导航也占一步。滚动全程限一次。画面出现弹层、页面意外切换、模型弃选或动作缺少反馈时停止并保留证据。

调度模式支持 1 到 100 步，共用 260 秒 Robot 时间预算。`frontier-exhausted` 表示授权动作全部得到交互反馈，`step-budget` 表示达到步数上限，`frontier-blocked` 表示没有可达的授权入口。`map.json` 中的 `schedule` 汇总历史证据数、本轮验证和剩余动作，`pages[].schedule` 记录当时的决策依据与候选回程，`transitions` 记录实际执行结果。`snapshot.pending` 供下一轮审核。完整调度路径独立保存，可由 `auto` 读取。每一步仍由 Robot 保存 Trace 和 App Map 待审核记录。

## P3 白盒只读导航

`navigation.mjs` 使用与 `explore path` 相同的 `openExploration` 和 Robot。目标应用需要已声明源码 revision 的测试构建、访客 Mock 场景、已审核的白盒计划，以及可重复回到的已知起点。运行前在目标项目执行 `fliwright explore plan --mode whitebox --trust-project --json`，核对 revision、路由和候选，使用 `--review` 提交至少一个已核对的场景步骤，保留 Dart 诊断。若页面通过带 Key 的 Scaffold 标识，按实际观测在审核的 `groups[].surface` 绑定到对应的路由，并在步骤中指定相同的 `to` 页面 ID。

```bash
node "$FLIWRIGHT_ROOT/packages/fliwright-cli/scripts/vision-explorer/navigation.mjs" \
  --device "$SIMULATOR_UDID" --app "$APP_BUNDLE_ID" \
  --scenario app.navigation.guest --policy safe-navigation --trust-project \
  --plan-id "$PLAN_ID" --build-id "$BUILD_ID" --home-route /home \
  --share-screenshots --steps 100
```

第一次空路径只观察场景，起点须与 `--home-route` 匹配。每帧按同一 `evidenceId` 读取原图和控件，蓝色编号表示静态策略和 Robot 均已放行。Codex 收到 Flutter 截图、编号图、公开控件信息和页面名称，源码与路径 ID 在本地核对。调度器按模型优先级、先浅后深排队。每次从已核对的起点重建路径，Robot 逐跳确认，自动把新入口补进白盒计划。同一页面状态的同一动作只入队一次。

空路径扣 1 步，之后每条路径按请求的入口总数扣步，含前置跳转。`spent` 统计预算，`runs[].attempts` 记录实际派发。两者可能不同。临时目录中的 `map.html` 可直接查看，`map.json` 保留运行后的 `planId`、前后覆盖率、阻塞原因和 Trace ID。`frontier-exhausted` 表示当前可达且经模型选择的队列已耗尽。未到达的静态候选仍需其他可验证路径或场景。

## 跨任务记忆

| 参数 | 行为 | 截图共享 |
| --- | --- | --- |
| `--memory learn` | 从当前场景重新学习并保存有完整执行证据的路径 | 需要 `--share-screenshots` |
| `--memory auto`（默认） | 优先使用已验证动作，遇到新页面、新候选或同页状态变化时重新规划 | 需要 `--share-screenshots` |
| `--memory replay` | 严格按已保存的动作顺序回放，缺少记录、现场不匹配或结果偏离时停止 | 只用本地截图，模型调用为零 |

重复运行时使用同一测试构建、场景和设备环境。严格回放使用与学习时相同的 `--steps` 和 `--allow-action` 集合，去掉 `--share-screenshots`，指定 `--memory replay`。每次仍需提供本次授权。调整允许的动作后可用 `auto` 增量探索。完整运行结束时，脚本将有证据的页面名称、控件绑定、动作及到达状态原子写入 Discovery Store 当前工作区的 Robot 目录。每个应用、构建、场景、环境、步数和授权组合保存最近一次完整路径。截图与 VM 地址不写入路径文件。

读取记忆时检查 Robot Trace 的内容哈希、场景、构建、动作及前后状态。命中后再用现场可执行候选集合、视口、控件位置、动作类型和滚动方向重建编号。动态列表首次加载时，脚本最多等待 3 秒让先前观察到的目标出现。滚动距离可以有差异，跨滚动状态只复用同页固定导航栏的入口。选择的动作或目标页面偏离时停止。纯本地回放可在缺少 Codex CLI 的机器上运行。

## P4 交互分析

使用上面的 `navigation.mjs` 命令，更新 Bridge 后重新构建应用。报告按帧统计编号、模型命名、点击候选、Flutter 可用、稳定身份、精确 Key 和获准导航的数量。全屏手势和嵌套手势也可能命中，数量不能直接用于计算识别准确率。`RawGestureDetector` 的手势工厂只提供待核对的候选，`overlaps` 标记同帧中区域完全重合的可用控件编号。

本地白盒分析记录 Tab 切换、返回、分页、状态更新、Notifier 调用和触觉反馈的方法线索。复合回调保留所有候选目的地，只有通过同帧唯一绑定和 `safe-navigation` 检查的编号可排队。若布局变化且整条路径尚未派发任何动作，调度器最多重新排队两次，每次按完整路径扣除预算并重新复核。`runs[].attempts` 记录实际派发，`runs[].retrying` 标记重新排队的路径。

## 轮内计划复用

每轮探索单独保存各页面上一次的计划。已执行动作从计划头部移除。当前帧的可执行集合须与剩余计划完全匹配，且动作身份、类型、控件位置、滚动方向、视口和环境均须一致。每次都重新解析当前编号和队列引用。

- 同页点击后，若 Bridge 状态标识相同，脚本对比派发前后的 Flutter 截图。点击区域至少 8 个采样点的任一 RGB 通道差值超过 10% 时，可尝试下一项。局部变化提供交互反馈，排序结果的正确性仍需业务断言。
- 返回已知状态，或滚动后确认同页状态变化时，仅复用固定位置的 `NavigationDestination`。
- 新页面、弹层、候选变化、反馈不足或绑定漂移时，交给 Codex 重新判断。Robot 发现派发目标不稳定或操作结果未知时停止。

`map.html` 内嵌编号图，可单独保存。每次运行的 JSON、原图及编号图存放在终端打印的临时目录。`memoryEvidence` 指向历史 Trace，`planFrame` 标记本轮计划来源，`stats.modelCalls` 记录实际模型调用次数。`snapshot.elapsedMs` 记录 Robot 执行时间，`stats.elapsedMs` 另含脚本准备和记忆存储，截止到报告生成前。`stepMs` 从上一步验证完成计至本步结束，首步从 Robot 启动前开始计时。`feedbackMs` 从派发开始计至 Robot 保存验证证据，`firstChangeMs` 记录期间第一次收到模拟器画面变化的时间。页面切换与滚动结果依据 Bridge 观测判定。

## P5 在当前会话读源码和选路

给上面的 `navigation.mjs` 命令加 `--source-session`。保持进程和标准输入打开，当前会话直接读本地应用源码。脚本不会启动 Codex 子进程。每次收到 `file` 和 `marked` 后，打开该 JSON 和编号截图，核对 revision、场景和 `evidenceId`。从 `controls[].sources` 的控件和回调位置反查构造参数、分支条件、被调用方法和路由注册。特别留意外部注入的回调、历史导航栈和状态写入。`sources` 只记录计划中匹配到的线索。

每帧通过标准输入发送一行 JSON。长回复可写在同目录下的 `<帧序号>.reply.json`，再输入一行 `@reply`。以下示例的证据和动作 ID 必须取自当前帧。

```json
{"evidenceId":"observation-…","page":"首页","features":[{"number":2,"name":"帮助","note":"检查调用方后确认使用默认跳转，预期进入帮助页"}],"priority":[{"number":2,"actionId":"target-….tap"}],"unmapped":[]}
```

`priority` 按顺序列出准备探索的获准入口。选中的控件必须有名称。对决定跳过的获准入口，在对应 `features[].note` 说明原因，结果标记为 `frontier-blocked`。无可走入口时传空数组。编号、动作、候选或证据不匹配时，脚本会拒绝选择并等待更正。入口 ID 和路径由调度器从现场证据生成，Robot 在执行前重新验证。报告中的 `reviewMs` 包含等待会话输入的时间，`runs[].ms` 记录各次路径执行耗时。
