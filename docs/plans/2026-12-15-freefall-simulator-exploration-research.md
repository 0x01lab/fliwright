# Freefall 对 Fliwright 功能探索和 iOS 模拟器的参考

2026-12-15 · 源码调研 · Freefall `8921e06d6e568c18507f24c5beaf840bd7038c04`

**可以将 Freefall 的低延迟架构用到 iOS 模拟器。** Bridge 可用时，优先减少每步重复的全量观察和编码，复用上一稳定帧做规划，派发时只复核当前目标。只有安装包时，先接现有常驻 XCTest runner，考虑新增轻量原生观察。需要持续视觉反馈时，再按模拟器 UDID 订阅画面并复用最新帧。这些改动覆盖的是探索工作流的「观察 → 执行 → 验证」。[探索工作流][workflow] · [RobotDevice][robot-device]

## Freefall 为什么显得快

| 机制 | 源码做法 | 对探索引擎的价值 |
| --- | --- | --- |
| 现成动作直接执行 | `start` 先匹配 `instant` 语法，命中才走 `NoModel`，继续检查画面可用性，并经过原有派发、校验与回执。原生客户端用一条 WebSocket 收 JSON 指令、发二进制媒体。 | 已验证入口、可定位 Tab、已知回放路径由本地 Robot 消费。未知页面、状态歧义或控件不足时调用视觉 Agent。Fliwright 的纯 Robot 路径已有无模型能力。 [Instant 入口][instant-start] · [Instant 执行][instant-run] · [连接][connection] · [Advisor][advisor] |
| 预先采集最新帧 | `SCStream` 常驻，默认上限 4 fps、长边 1280。先在像素缓冲采样亮度网格并计算变化区域，变化或心跳时才编码 JPEG。规划器读取近期帧。 | 预先准备模型输入，给慢消费者保留最新帧。用区域变化触发复查，结合语义变化和到达判据确认页面。采样网格曾漏掉几字符的变化，动画、计时器、光标也可能持续触发像素差异。 [采集配置][capture-config] · [编码门控][capture-gate] · [变化检测][frame-gate] · [规划取帧][plan-frame] |
| 控件与画面关联 | 在指定目标 app 时，`ax.elements` 带 `frameSeq`。控件表一次只读一个，积压时把待处理项更新成最新一帧，未变化只发 `unchanged`。执行元素动作前，用表 ID 找回原控件，复查目标 PID、角色、名称和位置。 | 复用上一轮的页面结构与图片，临近执行才重找候选。把临时控件引用绑定到设备、前台 app、视图和观测版本。发生滚动、转向或弹窗时作废可能过期的坐标和建议。 [控件表][element-table] · [引用解析][element-command] · [执行检查][element-validation] |
| 推理与派发重叠 | 模型输出每形成完整一行，就解析、启动校验并入串行执行队列。后台执行优先走原生 AX action，部分动作回退到按 PID 投递 `CGEvent`。 | 可以尽早准备下一项建议，但跨页面的后续动作仍需上一动作的结果。Robot 只执行一个已授权且复核过的目标，再根据新观察选择下一步。 [流式解析和队列][line-stream] · [AX 与 PID 输入][ax-first] · [事件目标][pid-event] |

README 的约 1 ms 是 Instant 命令的描述。源码仍会取可用画面、等待客户端回执，模型路径也单独计时。探索的可比指标是「选中候选到得到可信的新页面观察」以及单位时间新增的已验证入口。Freefall 自己把推理、派发、应用反馈、回送分别记录。 [性能说明][freefall-readme] · [计时输出][freefall-clocks] · [应用响应观察][app-response]

## Fliwright 当前每步的开销

- `RobotHost` 通过 Flutter Bridge 接 `RobotDevice`。`perform` 会重新采一帧、在视觉或计划模式取图并存证、等待稳定、再采一份不带图的完整控件目录、校验选中目标，然后派发。派发后再等待稳定、观察与存证。探索循环已有上一动作后的观察可供决策。Bridge 的 `discover` 每次遍历 widget 树，视觉模式和计划模式可同时启动 PNG 编码。这些是优先分段测量的环节。 [RobotHost][robot-host] · [逐步执行][robot-step] · [图片证据][robot-image] · [Bridge 观察][bridge-discover] · [队列循环][robot-loop]
- Bridge 已有帧对齐能力。它可在发现时锁定画面，并由 TypeScript 用 `frameId` 和 `viewId` 校验取回的 PNG。已知路径可以用上一份可信 observation 规划，再以最新目标的命中点、动作和相关上下文做最后核验。可考虑把「重校验目标 → 派发 → 返回观察结果」收拢到设备侧，同时保持租约、构建、动作授权及暂停/取消检查。只有确认页面身份或本轮证据需要时才增加截图编码。 [Bridge 帧绑定][bridge-frame] · [取图协议][capture-contract] · [Robot 派发前校验][robot-step]
- 当前 `ExplorationAdvisor` 已有视觉开关和模型预算，可发送当前帧及前一帧，但结构化输出只能引用已在目录中的候选。因此「已有控件时少问模型」可以复用现有路径。只有安装包、控件树缺失或覆盖不足时，「模型从画面发掘新入口并交给 Runtime 复核」仍需按工作流设计扩展。 [Advisor 输出与预算][advisor] · [逐屏发现提案][workflow]

## 本机只读抽样

Xcode 26.6、iOS 26.5、已启动的 iPhone 17 Pro 模拟器。每种格式先预热一次，再测 20 次独立 `xcrun simctl io booted screenshot --type=…`，从启动进程到退出，含读取画面、编码和写临时文件，核对文件签名后删除。采样覆盖一次静态画面，无 App 切换或输入动作。

| 格式 | P50 | P95 | 文件大小中位数 |
| --- | ---: | ---: | ---: |
| PNG | 119.1 ms | 295.9 ms | 153.5 KiB |
| JPEG | 129.9 ms | 690.7 ms | 171.0 KiB |

这组数据仅度量独立截图命令，包含进程和文件开销。样本量有限，P95 受调度噪声影响。尚未测量 Bridge 或 XCTest 的观察、派发、动画完成速度，也未运行 Freefall 做端到端对照。

另用受系统信任的宿主 macOS AX 客户端读取 `com.apple.iphonesimulator` 的窗口树。该窗口返回 12 个角色节点，其中有工具栏、按钮、分组和静态文本。这次读取没有得到足以识别和重新定位目标 iOS App 控件的证据。不同 Xcode、窗口状态和系统辅助功能配置可能暴露不同内容。

## iOS 模拟器的控制路径

| 路径 | 能力和维护成本 |
| --- | --- |
| macOS Accessibility、Core Graphics、ScreenCaptureKit | 可以围绕当前可见的 Simulator 窗口做本地交互演示。macOS AX 的入口按宿主应用 PID，屏幕点击按宿主坐标，窗口缩放、位置、焦点和遮挡都会影响实现。Simulator.app 自身能通过私有 AccessibilityPlatformTranslation 和 CoreSimulatorBridge 转译一部分 guest 语义。即使宿主 AX 能读到这个投影，它的元素粒度也可能比 XCTest 粗，无法当作绑定指定模拟器的完整语义树或无窗口执行入口。[Apple AXUIElementCreateApplication][apple-ax] · [Apple CGEvent.post][apple-event] · [Apple SCContentFilter][apple-sc] · [idb 的宿主语义读取][idb-host-ax] |
| Xcode `simctl` | 适合按 UDID 执行单次截图、录像和环境设置。本机 Xcode 26.6 的 `xcrun simctl help io` 和 `xcrun simctl help ui` 提供这些能力，帮助里没有通用的点按、滑动或读取 guest UI 树入口。高频 fork/exec 还会重复建立工具到 CoreSimulatorService 的连接。[idb 对 simctl 调用成本的说明][idb-simctl] |
| Fliwright 已有的 XCTest Runner | Runner 按明确的 Simulator UDID 由 `test-without-building` 启动一次，在设备内常驻，宿主 broker 通过 loopback 长轮询即时投送命令，每次动作走 XCTest 并检查目标仍属于最新快照以及当前可交互性。这条路径已经做了 Freefall 式的会话常驻，优先测量快照和 XCTest 调用本身。[启动方式][fw-runner-start] · [长轮询与即时投送][fw-broker] · [目标检查][fw-runner-actions] |
| idb 式模拟器直连 | 常驻宿主进程持有 CoreSimulator 连接。输入走 Simulator 的 HID 服务，无需前台窗口。画面可从 IOSurface 读取，guest UI 树可经私有的宿主转译，或交由在模拟器内运行的 `SimulatorFrameworkBridge` 批量读取。私有协议需要按 Xcode 和 runtime 验证，idb 同时维护 Indigo 与较新 CoreSimulator 的 DTUHID 路径，并记录了设备窗口与直连 framebuffer 的资源竞争。[idb 能力说明][idb-control] · [HID 版本选择源码][idb-hid-version] · [framebuffer 约束][idb-framebuffer] · [guest snapshot 源码][idb-guest-fetch] |

## Fliwright 原生探索路径的优先优化

1. **把显示几何探测移出稳定布局下的每次快照。** 现有 `snapshot` 每次调用 `XCUIScreen.main.screenshot()`，只用它取像素宽高，再除以比例得到点坐标。源码明确记录 hostless Runner 的 `UIScreen.bounds` 可能是旧尺寸。可在一个 Runner 世代、同一显示器和方向下复用经验证的屏幕几何，并在重启、旋转或显示配置变化时失效。证据截图仍可以按需独立采集。[现有快照实现][fw-runner-snapshot] · [证据截图传输][fw-screenshot]
2. **一次取基础树，按候选验证可交互性。** 现有快照对每个匹配的后代从 `XCUIElement` 读取 frame、label、enabled、hittable 等，再缓存可执行元素。Xcode 的公开 `XCUIElementSnapshotProviding.snapshot()` 可一次获得含标准属性的树，`isHittable` 则属于实时 `XCUIElement`。本机 Xcode 26.6 已用 iOS 18.0 模拟器编译目标对 `try app.snapshot()` 和 children 遍历完成类型检查。探索可以试用轻量候选快照，动作前用实时 element 查询校验唯一性和 `exists/isEnabled/isHittable`，同时保留既有 `NativePage.snapshot()` 完整语义、bundle allowlist、快照 ID 与设备世代检查。idb 同样将普通属性和需要 hit-test 的可达性分开。上游在 iOS 27 的一个 167 节点 Settings 场景报告基础树空闲时约 30 ms，需要可达性的逐节点读取约 1.6 s。这是上游特定场景的机制证据，Fliwright 的增益需实测。[Fliwright 原生快照][fw-runner-snapshot] · [调用端校验][fw-session] · [Apple snapshot API][apple-snapshot] · [Apple isHittable][apple-hittable] · [idb 的批量读取和可达性代价][idb-ax-cost]
3. **动作提速前先区分驱动耗时和结果等待。** XCTest 原生点按已经有目标预校验，原生文本替换固定包含 1.1 秒长按，文本替换的基线应单独统计。WebDriverAgent 的 idle 调整通过替换 `XCUIApplicationProcess` 的私有 selector 实现，因而适合用来定位原生慢点的来源。首轮实验可以在同一设备和 App 上分别记录快照、动作执行、等到可决策状态、证据编码时间，同时核对页面发现、动作命中和误触率。[Fliwright 点按及文本替换][fw-runner-actions] · [WebDriverAgent idle 实现][wda-idle]

验证阶段可优先用 Flutter 页、有系统权限弹窗的混合页、只有安装包的原生页三种 fixture，报告常驻后的 p50/p95 与冷启动时间，并覆盖旋转、键盘、列表滚动、前后台切换、两台模拟器同时执行。直接连接 HID 的实验应推迟到测量显示 XCTest 仍占主导以后，并保留按设备租约绑定、动作新鲜度验证及已交付且结果未知的写操作不得重放的现有约束。持续预览可复用此前 `serve-sim` 调研中的 framebuffer 思路。[设备绑定与 Runner 启动][fw-runner-start] · [未完成写操作语义][fw-broker-retry] · [serve-sim 调研](2026-12-02-serve-sim-cloud-live-preview-research.md)

## 建议的实验顺序

1. **量完整的一步。** 记录观察、目标复核、派发、首个画面变化、到达判据满足、截图和写盘的耗时，并单列等待模型的时间。白盒用现有 Robot 回放，黑盒用同一 App 的安装包走现有原生 Runner。对照当前实现和优化原型，比较 P50/P95、每分钟确认入口数、误触和过期目标拒绝情况。 [Freefall 计时][freefall-clocks] · [现有逐步执行][robot-step]
2. **先做最小的观察和执行闭环。** Bridge 路径复用可信观察并缩小最终复核范围。安装包路径试作 `RobotDevice` 原生适配，接 XCTest 轻量控件快照、点按和按需取图。用「首屏 → 一个 Tab → 一个子页 → 回溯」验证。双模拟器测试同名控件，确认观察、图片、动作和租约严格对应同一设备。 [RobotDevice][robot-device] · [Runner 派发][fw-broker]
3. **按测量决定是否使用持续画面与 HID。** 如果瓶颈在截图，先原型验证按 UDID 订阅 framebuffer，使用有限缓冲、最近帧序号和采集时间。派发后的首个变化用于调度复查，App Map 的覆盖记录以新观察满足到达判据为准。需要截图时，校验截图与该观察对齐。普通点击仍可由 XCTest 完成。如果瓶颈主要在已确认的 XCTest 动作，才比较直连 HID，同时覆盖无窗口、旋转、系统弹窗和租约丢失。 [framebuffer 约束][idb-framebuffer] · [HID 版本选择][idb-hid-version] · [证据判据][workflow]

[workflow]: ../superpowers/specs/2026-12-15-exploration-workflows.md
[robot-device]: ../../packages/fliwright-core/src/RobotExplorer.ts#L17-L24
[instant-start]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/src/freefall/server/session.py#L445-L456
[instant-run]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/src/freefall/server/session.py#L541-L554
[connection]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallClient/BrainConnection.swift#L4-L46
[advisor]: ../../packages/fliwright-core/src/ExplorationAdvisor.ts#L9-L80
[capture-config]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallClient/Capture.swift#L32-L45
[capture-gate]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallClient/Capture.swift#L312-L364
[frame-gate]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallClient/FrameGate.swift#L4-L55
[plan-frame]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/src/freefall/brain/loop.py#L466-L487
[element-table]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallClient/ClientSession.swift#L347-L413
[element-command]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallClient/ClientSession.swift#L679-L706
[element-validation]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallClient/Executor.swift#L448-L473
[line-stream]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/src/freefall/brain/loop.py#L515-L602
[ax-first]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallClient/Executor.swift#L264-L298
[pid-event]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallClient/EventPoster.swift#L79-L83
[freefall-readme]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/README.md#L74-L83
[freefall-clocks]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/src/freefall/brain/loop.py#L874-L884
[app-response]: https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/src/freefall/brain/loop.py#L456-L463
[robot-host]: ../../packages/fliwright-cli/src/session/RobotHost.ts#L11-L27
[robot-step]: ../../packages/fliwright-core/src/RobotExplorer.ts#L230-L317
[robot-image]: ../../packages/fliwright-core/src/RobotExplorer.ts#L167-L190
[bridge-discover]: ../../packages/fliwright-bridge/lib/src/extensions/discovery.dart#L28-L78
[robot-loop]: ../../packages/fliwright-core/src/RobotExplorer.ts#L391-L413
[bridge-frame]: ../../packages/fliwright-bridge/lib/src/extensions/discovery.dart#L55-L106
[capture-contract]: ../../packages/fliwright-core/src/DiscoverInteractions.ts#L103-L114

[apple-ax]: https://developer.apple.com/documentation/applicationservices/1459374-axuielementcreateapplication
[apple-event]: https://developer.apple.com/documentation/coregraphics/cgevent/post(tap:)
[apple-sc]: https://developer.apple.com/documentation/screencapturekit/sccontentfilter
[apple-snapshot]: https://developer.apple.com/documentation/xcuiautomation/xcuielementsnapshotproviding/snapshot()
[apple-hittable]: https://developer.apple.com/documentation/xcuiautomation/xcuielement/ishittable
[idb-host-ax]: https://github.com/facebook/idb/blob/4b872257ad1e8d6f50f49ced1ed19280ad96d331/FBSimulatorAX/README.md#L51-L77
[idb-simctl]: https://github.com/facebook/idb/blob/4b872257ad1e8d6f50f49ced1ed19280ad96d331/FBSimulatorControl/README.md#L144-L150
[idb-control]: https://github.com/facebook/idb/blob/4b872257ad1e8d6f50f49ced1ed19280ad96d331/FBSimulatorControl/README.md#L117-L132
[idb-hid-version]: https://github.com/facebook/idb/blob/4b872257ad1e8d6f50f49ced1ed19280ad96d331/FBSimulatorControl/HID/SimulatorHIDTransportSelection.swift#L23-L53
[idb-framebuffer]: https://github.com/facebook/idb/blob/4b872257ad1e8d6f50f49ced1ed19280ad96d331/FBSimulatorControl/README.md#L190-L204
[idb-guest-fetch]: https://github.com/facebook/idb/blob/4b872257ad1e8d6f50f49ced1ed19280ad96d331/SimulatorFrameworkBridge/Swift/AccessibilityService.swift#L1705-L1743
[idb-ax-cost]: https://github.com/facebook/idb/blob/4b872257ad1e8d6f50f49ced1ed19280ad96d331/FBSimulatorAX/README.md#L102-L125
[wda-idle]: https://github.com/appium/WebDriverAgent/blob/30aac069ecf7891fe1673482d3e962b181e714b5/WebDriverAgentLib/Categories/XCUIApplicationProcess%2BFBQuiescence.m#L19-L74
[fw-runner-start]: ../../packages/fliwright-native/src/ios/XctestRunner.ts#L54-L59
[fw-broker]: ../../packages/fliwright-native/src/ios/RunnerBroker.ts#L130-L166
[fw-broker-retry]: ../../packages/fliwright-native/src/ios/RunnerBroker.ts#L76-L99
[fw-runner-actions]: ../../packages/fliwright-native/runners/ios/FliwrightRunner.swift#L92-L124
[fw-runner-snapshot]: ../../packages/fliwright-native/runners/ios/FliwrightRunner.swift#L142-L197
[fw-session]: ../../packages/fliwright-native/src/ios/XctestSession.ts#L26-L49
[fw-screenshot]: ../../packages/fliwright-native/src/ios/XctestSession.ts#L51-L59
