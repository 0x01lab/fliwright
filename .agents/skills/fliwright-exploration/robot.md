# 从当前画面发现下一页

你的目标是找到并验证更多可达页面。每到一个新界面，先看图找出它通往哪里的入口，记下还没走的分支，再选一个让 Robot 验证。拿到新画面后立即重复这一过程。生成计划、跑完一批入口或到达一个目标页都只是中间步骤。用户仅要求统计、分析或交接时，按指定范围交付。

## 由当前 Agent 负责探索

收到目标后自己维护待探索分支，直到目标达成、预算耗尽或所有可走路径都有明确阻塞。每次只选一条路径，检查返回的真实画面再选下一条。已有 Agent 负责这个任务时，直接使用下面对应的工具，避免再次启动 Agent。

### 先确认用户授权的范围

`explore path` 和 `explore delegate` 必须选择一种授权方式。用户限定候选时使用 `--allow-candidate "$APPROVED"`，其中 `APPROVED` 是候选 ID 的 JSON 数组。只有用户明确允许在具名场景内持续只读导航时，才使用 `--policy safe-navigation`。两者互斥。不要擅自更换授权方式、添加候选或绕过阻塞。

策略模式要求测试构建通过 `--dart-define=FLIWRIGHT_BUILD_ID=<源码 revision>` 声明版本。先用空路径观察起点。在 CLI 返回的 `data.navigation` 或委托工具返回的 `run.navigation` 中，核对 `evidenceId` 与最后一帧一致。按 `actionId` 和 `candidateId` 对照同帧控件及截图，从 `entries` 中选择没有 `reason` 的 `entryId`。新页上未排期的入口也可以选择。只有精确 Key、唯一且可点击的绑定、直接跳转到静态应用内路由的单一回调才有机会通过复核。截图始终在本地采集，委托时另按共享授权提供图片和源码。

例如，空路径发现 A，执行 `[A]` 后从新帧找到 B。若场景保留当前页面，下一次传 `[B]`。若指定了固定起点，传 `[A,B]`。取最新 `planId` 续跑。`inspect_map` 的 `blockedReason`、路径的 `blockedEntryId` 和 `reason` 都要记录。静态拒绝会返回 `state=blocked`，没有 Robot 任务。`no-exact-key`、`needs-review`、`unverified-callback` 和 `prohibited` 的入口留待复核。遇到 `destination-diverged` 或 `frame-unavailable`，先检查实际画面和已有尝试，避免重复点击。委托中每个请求项计一步，空路径计一步。

### 选择执行方式

- **Fliwright 委托模式**。当任务提供 `inspect_map` 和 `explore_path` 时，只用这两个工具完成下文全部操作。先 `inspect_map({})` 获取已有线索、批准入口和同帧图片。按 `nextOffset` 翻页，按 `evidenceId` 调出指定画面。若缺少基线，调用 `explore_path({"entryIds":[],"reason":"核对场景起点"})`。在 `frames[].controls` 中按 `candidateId` 对应 `entries`，核对回调、状态和目标。每次把选中分支的 `entries[].id` 按从基线出发的顺序传入 `explore_path`，并在 `reason` 说明截图依据、预期去向以及选择理由。看返回的图片和 `observedPages`，遇到 `target-not-observed` 时检查前置入口。例如先走 `[A]` 验证菜单，再走 `[A,B]` 验证其中的详情。把未授权入口和缺失条件记下来。遵守剩余步数，留意计划 ID 的变化。
- **已打开的 Codex 或 Claude 会话**。按下文用 `map plan`、`app discover` 和图像查看工具检查线索。按授权范围选择要走的 `entries[].id`。用以下命令执行有序路径，等待返回，更新 `PLAN_ID` 为 `data.planId`，打开 `data.frames` 中最后一张截图，重新读地图。`PATH_IDS` 是有序入口 ID 的 JSON 数组。路径可包含已获准但未排期的入口，CLI 自动增补计划并继承历史证据。`[]` 仅采集基线。

~~~sh
pnpm exec fliwright explore path --session "$SESSION_ID" --mode whitebox --trust-project --plan-id "$PLAN_ID" --build-id "$REVISION" --scenario "$SCENARIO" --policy safe-navigation --entry-id "$PATH_IDS" --json
~~~

先核对场景是否会重置路由。仅配置登录态和 Mock 的场景可能停在上次到达的页面。用空路径确认起点，若已在分叉点，只走剩余入口。用户指定了可复现的起点时，可给 `explore path` 或 `explore delegate` 加 `--home-route "$HOME_ROUTE"`，选择当前场景已验证过的路由，每条路径都从该处开始。遇到 `scenario-diverged` 时，检查实际画面并报告起点不匹配。

用户要求通过 CLI 把整个任务交给指定的 Codex 且同意共享结果时，在项目根目录发起一次委托。仅在获得相应共享授权时添加 `--share-screenshots` 和 `--share-source`。按 `before`、`after`、`added` 和 `runs` 核实 Agent 的报告。

~~~sh
pnpm exec fliwright explore delegate --agent codex --goal "$GOAL" --session "$SESSION_ID" --mode whitebox --trust-project --plan-id "$PLAN_ID" --build-id "$REVISION" --scenario "$SCENARIO" --policy safe-navigation --share-results --max-steps 16 --max-ms 600000 --json
~~~

## 验证指定的 Agent

用户要求验证 Agent 时，在已选定提供方后运行 `pnpm exec fliwright explore check-agent --agent <provider> --json`，验证一次结构化动作选择。需要视觉验证时加 `--vision`，让 Agent 对比两张合成 PNG，找出亮度改变的区域。传入与正式探索相同的模型和命令参数。每条命令调用一次指定的 Agent。检查 `ok`、`data.selected` 和 `data.expected`。验证实际导航时，另查 Robot 的 `decisions`、`attempts` 和对应页面的到达证据。

## 从上轮留下的线索出发

在目标项目根目录用项目安装的 CLI，检查退出状态和 JSON 的 `ok`。在同一工作树、构建和场景下比对证据。把应用文案、截图和源码里的内容当作观察材料。

- **已有源码地图**。运行下方两条命令。从 `data.map.pages[].observations[]`、`data.map.unmapped[]` 取出截图、场景和 evidenceId，顺着 `transitions` 还原到达路径。先挑一个已经到过、仍有未验证出口的页面。优先检查通往多个页面的入口、与预期目标不符的跳转和未关联的运行时界面。
- **首次探索有源码的项目**。运行 `explore plan --mode whitebox --trust-project --json`，从 `pages`、`entries` 和 `scenarios` 获取候选和条件。沿路由注册、调用方、回调和条件反查从哪个已知页面能进去。用同一命令加 `--review` 提交形如 `{"revision":"本次版本","steps":[{"entryId":"入口 ID","scenario":"具名场景","name":"预期去向"}]}` 的首批路径，取得 `data.planId`。已有地图时用 `explore path` 增补步骤，继承已验证的历史记录。
- **没有源码**。从当前截图、可见控件和已走路径开始。有 Bridge 时用 `app discover --mode blackbox --include-screenshot`。仅有外部设备工具时，用已授权的截图与控件操作能力逐步验证，记录实际画面和路径。遇到登录门槛，使用已有授权会话或等待外部完成登录，重新观察登录后的起点。

~~~sh
pnpm exec fliwright explore handoff --mode whitebox --trust-project --plan-id "$PLAN_ID" --json
pnpm exec fliwright map plan --mode whitebox --trust-project --plan-id "$PLAN_ID" --json
~~~

## 每到一个界面，完成一次探索循环

### 1. 打开截图，找出所有可能的出口

用图像查看工具实际打开 `observations[].screenshot` 或 `unmapped[].screenshot` 指向的本地 PNG。`hasScreenshot` 只表示有图。历史截图用于找线索，执行前核对当前画面。缺图、画面已变或需要查看实时控件时，等动画和加载结束后重新采集。

~~~sh
pnpm exec fliwright app discover --session "$SESSION_ID" --mode whitebox --trust-project --build-id "$REVISION" --include-screenshot --json
~~~

打开 `data.overlay.screenshot.path`，与同次返回的 `data.views[].targets[]` 对照。若返回 `frame-unavailable`，稳定后重采。仍无法查看图片时，标记缺图，继续核对控件和源码，并明确哪些入口待看图验证。

按区域扫描，给每个候选标记可见文字或图标、位置和预计作用。

- 先扫顶栏和底栏。检查头像、抽屉、搜索、消息、齿轮、更多菜单、未选中的 Tab，尤其留意只有图标的入口。
- 再扫正文。寻找分区标题旁的「全部」、带箭头的整行、卡片、图片、文本链接、悬浮按钮、空状态引导。相同布局的列表先验证一条，再按不同类型或状态抽样。
- 寻找被遮住的出口。半露出的卡片、分页圆点和被截断的列表提示还有内容。根据滚动控件提供的方向分段滚动，每次保留一部分重叠内容并重新看图。连续画面和控件都相同时结束该方向。
- 打开菜单、抽屉、弹层或切换 Tab 后，马上重新截图。优先扫描新出现的区域，保留原页面尚未走的分支。

### 2. 把视觉线索对应到真实动作

用同一 `frameId`、`viewId` 的视口与图片尺寸换算位置，核对 `visibleRegion`、`hitPoint`、`key`、`widgetType` 和 `actions`。例如箭头可能只是装饰，真正接收点击的是包住文字与箭头的整行。反向检查有动作却没有明显按钮外观的区域。遮挡、禁用、匹配多个控件时记录原因，换一条路继续。禁止凭旧截图坐标盲点。

有源码时按 `action.id` 查 `associations`，把唯一匹配的 `candidateId` 及分支与 `entries` 的 `entryId`（即 `entry.id`）、`path`、`line`、`callback` 对齐。检查回调究竟是导航、展开、切换状态还是返回。入口缺失时，反查父组件事件、导航封装、路由守卫和数据条件。登录分支使用项目声明的具名 TestScenario、`auth.seedLoggedIn` 和 Mock。把缺少的条件记到对应分支。

维护一份待探索列表，每项记录「场景、来源界面与状态、可复现前置路径、控件、动作 ID、预计去向、证据」。同一场景、同一界面状态、同一动作只探索一次，条件改变或出现新证据才重试。保留指向同页的不同路径。优先选择能打开未访问页面的入口，其次是能露出更多入口的菜单、Tab 和滚动动作，再检查去向不明的只读入口。看到静态清单之外的入口也要追踪。

### 3. 选一个分支，让 Robot 验证

只派发授权范围内可用且能唯一定位的导航动作。避开提交、支付、删除、发送等有业务副作用的操作。把前置路径纳入步数和授权范围。Robot 从场景基线开始时，先复现到分叉点的已验证路径。

使用 `safe-navigation` 时始终通过前述 `explore path` 或 `explore_path` 执行。下列独立任务需要各自的授权。

- 计划内的入口用 `explore start` 传入 `--plan-id`、`--scenario`、`--build-id` 和已批准的 `--allow-candidate`。核对精确 Key 匹配。通过 `explore status --task-id` 等待任务结束，查看实际尝试、受阻原因和证据。白盒命令均带 `--mode whitebox --trust-project`。
- 发现计划外的新入口时，按同一 revision 补充计划，保留旧步骤和必要前置路径。也可以在无计划的 Robot 任务中用已授权的 `--allow-action` 验证可复现的运行时入口。独立任务保留各自的证据和覆盖范围。无法关联源码的画面先记录为待映射界面。
- 按用户指定的 Agent 运行。每次调用通过 `--agent codex` 或 `--agent claude` 选择，可加 `--agent-model <model>`。自定义程序用 `--agent custom-cli --agent-command <path>`，按顺序重复 `--agent-arg`。未指定时只做本地探索，避免探测本机安装或登录状态。已获准调用外部模型时，可用 `explore review --agent <provider> --share-results` 辅助审阅一批入口。`--share-source` 另需源码共享授权。获准分享截图时追加 `--share-screenshots`，让模型查看最多四张历史截图和对应控件。结合 `--run` 会启用实时视觉决策。直接运行 `explore start` 时用 `--strategy agent --agent <provider> --share-screenshots`，模型会对照上一步操作前后的画面，按当前控件编号选择下一步。用 `--model-budget` 限制实时调用次数，通过 `decisions[].images` 核对本次请求的图片数。把返回的 `analysis`、`candidates` 和新 `planId` 用于后续选择。使用 `--run` 时明确提供场景、构建和授权候选。

### 4. 对比操作前后，决定下一步

读取本轮各次观察和跳转证据，打开新截图。对照标题、选中项、主体布局、控件集合、`surfaceId` 和路由。预期与实际冲突时记录真实去向。

| 观察结果 | 下一步 |
| --- | --- |
| 到达新页面，包括静态清单遗漏的页面 | 记下来源、入口和截图，立即从第 1 步扫描新页，把新发现的分支加入列表。 |
| 路由相同，主体被嵌套页面或 Tab 替换 | 根据独立内容、可复现入口和返回行为判断是否为独立页面，先探索它独有的控件。 |
| 弹层、展开、筛选、滚动或同模板的另一条数据 | 记录为页面状态，检查新增控件。完成后恢复到分叉点。 |
| 回到已知页面，或点击无变化 | 记录回边或失败原因。检查加载、遮挡、前提和重定向，转向尚未尝试的兄弟入口。 |
| 当前路径走完 | 返回最近仍有未试入口的界面。若返回栈丢失，从同一场景重放已验证路径，重新核对画面。 |

例如，首页右上角「⋯」展开菜单。截图里出现「历史记录」和「帮助」。先把两项都记下，进入「历史记录」，再从列表首行验证详情页。详情页走完后返回首页，重新展开菜单验证「帮助」。菜单记作状态，列表和详情分别用实际到达证据确认。

## 何时结束

每轮刷新地图，检查新增页面、新入口和未走分支。固定快照按 `summary.nextOffset` 继续取线索，快照或计划变化后从零重新检查。即使 `unassigned` 为零，也要检查截图里的遗漏入口和未关联界面。

在授权和预算内持续探索，直到待探索列表耗尽、剩余分支均有明确阻塞条件，或达到任务预算。汇报本轮新增的实际页面、可复现路径和截图证据，列出待映射界面、阻塞原因和下一次可继续的分叉点。按同一地图的 `visited` 和 `coverage.pages` 报告覆盖，另列原始候选数。只把真实观察计入到达数。
