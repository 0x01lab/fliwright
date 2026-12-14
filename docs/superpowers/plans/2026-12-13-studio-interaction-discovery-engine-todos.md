# Fliwright 平台交互发现、探索与 Living App Map TODO

[Living App Map 与 Git 集成设计](../specs/2026-12-14-living-app-map-and-git.md) 对应 LM01–LM14。沿用 P0–P8，P0 先用固定样例验收增量与审核契约，P4 再验收真实文件、Git 和 CLI 操作。

依据：[交互发现引擎架构 §1–7](../specs/2026-12-13-studio-interaction-discovery-engine.md) · [Studio 总 TODO](./2026-12-13-fliwright-studio-todos.md) · [Studio PRD §10、§11、§14、§16](../specs/2026-12-13-fliwright-studio-prd.md)。

**首个可交付结果（P2）**：不安装 Studio、不启动 Studio Host，连接固定 Flutter 样例，连续执行拟新增的 `fliwright app discover --mode blackbox --json`。结果能区分可点击、仅可拖动、禁用和被遮挡的区域，给出判断依据，不触发回调、不滚动、不改变业务状态。P3 再用同一观察验收原生热区。

## 交付与分工

| 里程碑 | 专项编号 | 主责与交接物（数字为 [Studio 任务包](../../studio/README.md)） | 对接总 TODO |
| --- | --- | --- | --- |
| P0 · 共享契约 | PF01、ID01–ID02、LM01–LM04 | 04、07 交付版本、增量与审核样例 | B03–B04、D01、Q04–Q05 |
| P1 · Bridge 只读观察 | ID03–ID06 | 07 提供动作证据和 LM05 所需的可比观察 | B08、D02 |
| P2 · 发现 CLI | ID07–ID08、PF02、LM05、ID10 | 07 验证目录、待审变化与工作树保持原样 | D01–D02 |
| P3 · Studio 热区 | ID09 | 03、07：以 P2 观察验证原生画布 | A03–A09、D04 |
| P4 · 无头地图 | PF03、LM06–LM08 | 07、04 验收增量建图、审核写入、Git 差异与历史 | B04、D01–D03、D06、Q05 |
| P5 · Robot CLI | ID11–ID20、PF04、LM09 | 08、04 验收定向复查、控制、回放与停止报告 | B05、C06–C08、D05–D07 |
| P6 · Studio 任务控制 | PF05、LM10 | 04、08、07 验收同一会话与跨端审核 | B03–B04、C07–C08、D04、D07 |
| P7 · 白盒 CLI | ID21–ID26、LM11 | 07 验收源码候选、Git 影响与隔离 | B02、C07、D02–D04 |
| P8 · Agent 与报告 | ID27–ID32、PF06、LM12 | 08、07、06 先验收分版本报告，再由 Studio 复核 | B07–B08、C05、D03–D09、F02 |

平台按 P0 → P1 → P2 → P4 → P5 → P7 → P8 的无头部分推进；P3 和 P6 分别依赖 P2、P5，不阻塞平台。ID09 可先用 ID02 样例开发，真实联调后再勾选。ID32 汇合两条线。总表编号是集成点，不要求先做完父任务。保留原 ID 编号，PF 为新增的平台与跨端任务。每项勾选时附测试或可复现的验收记录。

发现只读，调度器独占执行决策，Agent 只提供建议。候选存在、当前能否执行、实际结果分别记录。以下命令是设计目标，不代表已经可用。命令变化需补 CLI 回归测试；新增依赖或跨包调用先审核 Harness 约束并运行 `node scripts/verify-harness.mjs`，不预设新包。

## P0 · 共享契约与两版地图样例

2026-12-14 完成 Core 无头契约验收。可复用样例见 [交互与任务](../../../packages/fliwright-core/tests/fixtures/discovery.ts) 和 [两版地图与工作树](../../../packages/fliwright-core/tests/fixtures/living-app-map.ts)。[发现契约测试](../../../packages/fliwright-core/tests/discovery-contracts.test.ts) 与 [Living App Map 测试](../../../packages/fliwright-core/tests/living-app-map.test.ts) 覆盖本阶段。Git 使用注入的版本上下文，Overlay 使用序列化快照，`apply` 以内存项目和文件变更计划验收。实际 Git、持久化路径和磁盘写入由 LM06–LM08 验收，设备与租约接入由 PF04 验收。

可运行 `pnpm --filter @fliwright/core test tests/discovery-contracts.test.ts tests/living-app-map.test.ts` 重现本阶段的验收。

- [x] PF01 **约定共享调用与会话。** Core 导出版本化的输入、结果、错误及工件引用，覆盖能力缺失和权限拒绝。由 `projectId / taskId / runId`、`seq` 和请求键表达快照、重试和取消语义。
- [x] ID01 **约定交互记录。** 定义 `InteractionTarget`、`ActionSpec`、`BranchCandidate`、`TargetObservation`、`InteractionAttempt` 和 Trace。验证同一目标的两种动作、两个状态、帧内几何和有证据的导航转移。
- [x] ID02 **建立可复用样例。** 固定视口、截图、状态、动作预期表和操作计数器。覆盖禁用、纯拖动、嵌套手势、只读输入、遮挡、懒列表和自绘区，包含缺图、错帧和多视图数据。
- [x] LM01 **固定版本和文件契约。** 两版资产页区分稳定 ID、Schema、语义摘要、Git 与 Build/Scenario。验证按 ID 分片、确定性排序、步骤顺序、人工标注和运行时字段边界。
- [x] LM02 **固定三层地图与工作树上下文。** 在内存中合成 Git 基线、含本地编辑的工作树和待审 Overlay。已验证无 Git、双工作树、切分支、迟到事件、模式隔离和通过快照恢复待审记录。
- [x] LM03 **固定增量状态转换。** 同页改版保留 ID。验证新增入口与实际转移、不可比缺席、复查未见、疑似下线、确认下线、重新出现和身份歧义。历史保留，重复输入幂等，构建间验证独立。
- [x] LM04 **固定审核写入契约。** 内存样例覆盖依赖、语义与文件变更、部分批准、拒绝旧预览、幂等重试、显式下线审核、用户编辑冲突和放弃。

## P1–P2 · 从只读观察到 CLI 首次交付

- [x] ID03 **划定只读入口。** [Bridge discovery](../../../packages/fliwright-bridge/lib/src/extensions/discovery.dart) 读取控件绑定、语义和渲染树，只进行命中采样。
- [x] ID04 **识别离散手势。** 返回点击、双击、长按和拖动依据，并保留嵌套动作和禁用原因。
- [x] ID05 **识别有状态控件。** 返回读写状态、开关可用性、滑块范围及滚动方向与偏移，标记滑动删除风险和无依据的自绘区域。
- [x] ID06 **计算可见区域。** 在视图逻辑坐标中裁剪并采样。默认最多 17 点，首个可靠命中即停止。真实 macOS 双窗口通过视图归属、尺寸、边界和命中点验证。单视图可返回同帧 PNG，多视图返回各自的几何数据和 `frame-unavailable`。
- [x] ID07 **贯通 Bridge、Core 与共享 Runtime。** 协议验证涵盖动作、方向、不可用原因与帧标识。单视图 PNG 另作文件保存，错帧及错视图结果丢弃。
- [x] ID08 **归一目标身份。** 黑盒使用作用域内的 Key 或语义标识，结构回退和重复身份标为 `needs-review`。源码身份补充由白盒阶段验收。
- [x] PF02 **注册 `app discover`。** 命令支持黑盒模式、会话和单一 JSON 结果。回归测试验证缺少模式、白盒拒绝、缺少 Bridge 和协议不匹配。
- [x] LM05 **从真实观察产生本地增量。** CLI 在仓库外保存证据和 Overlay。重复调用稳定去重，金额变化保持既有结构，布局和交互分别生成指纹。
- [x] ID10 **验收 CLI 只读发现。** 真实 Flutter 引擎样例运行两次命令并保存工件。App 回调次数、焦点、滚动偏移和路由一致，Git 状态、staged/unstaged Diff、暂存区字节和未跟踪文件一致。

2026-12-14 验收使用 Flutter `flutter_tester` 引擎和真实 Dart VM Service。修正组件归属后样例返回 14 个目标，Overlay 从 14 条待审保持为 14 条，第二次新增 0 条。复现见 [Flutter 样例](../../../packages/fliwright-bridge/test/discovery_test.dart) 与 [CLI 验证脚本](../../../packages/fliwright-cli/tests/discovery-live.mjs)。构建 Core、CLI 后，在 `packages/fliwright-bridge` 运行：

```sh
FLIWRIGHT_DISCOVERY_EVIDENCE=/tmp/fliwright-discovery-evidence \
FLIWRIGHT_DISCOVERY_VERIFY="$PWD/../fliwright-cli/tests/discovery-live.mjs" \
flutter test --enable-vmservice test/discovery_test.dart
```

证据目录保存测试样例的 `discovery-observation.json` 和 `discovery-frame.png`，可用于 ID09 对齐验证。

### ID06 采样与双窗口验收

Flutter 3.47.8、macOS arm64，五个固定目标分别为无遮挡、中心遮挡、边缘窄条、角落窄区和全遮挡。每档预热 50 次后取 7 批 × 200 轮的中位数，耗时仅计命中采样。运行 `flutter test test/discovery_sampling_test.dart` 可重现。

| 最多采样点 | 微秒／目标 | 误报 | 漏报 |
| --- | ---: | ---: | ---: |
| 1 | 1.60 | 0 | 3 |
| 5 | 2.41 | 0 | 2 |
| 9 | 2.83 | 0 | 2 |
| 17 | 3.30 | 0 | 0 |

双窗口验收使用同一个 Flutter Engine。两个窗口分别返回 420 × 330 和 620 × 450 的逻辑视口。连续两次发现的目标、坐标和待审 ID 一致，第二次新增 0 条。临时 Runner 使用实验窗口 API，生产 Bridge 使用 Flutter 的渲染视图接口。

在仓库根目录构建 CLI 后，准备临时 Runner。启动后从终端读取它的 VM Service 地址。

```sh
repo_root="$PWD"
fixtures="$repo_root/packages/fliwright-bridge/test/fixtures"
fixture_root=$(mktemp -d)
flutter create --empty --platforms=macos --no-pub --project-name discovery_fixture "$fixture_root"
cp "$fixtures/discovery_multiview.dart.fixture" "$fixture_root/lib/main.dart"
cp "$fixtures/discovery_multiview_window.swift.fixture" "$fixture_root/macos/Runner/MainFlutterWindow.swift"
cp "$fixtures/discovery_multiview_app_delegate.swift.fixture" "$fixture_root/macos/Runner/AppDelegate.swift"
cd "$fixture_root"
flutter pub add "fliwright_bridge:{path: $repo_root/packages/fliwright-bridge}"
flutter build macos --debug --no-pub
build/macos/Build/Products/Debug/discovery_fixture.app/Contents/MacOS/discovery_fixture --vm-service-port=0
```

在另一个终端执行 [双窗口 CLI 验收脚本](../../../packages/fliwright-cli/tests/discovery-multiview-live.mjs)，参数依次为临时 Runner 目录和 VM Service WebSocket URL。保留地址中的认证路径，将协议改为 `ws://` 并在末尾追加 `ws`。

## P3 · 原生热区（独立集成）

- [x] ID09 **按需显示热区。** 将 ID10 同一观察的可见区域映射至截图纹理再应用画布变换。选中页面后才开启交互层，核对缩放、平移、裁剪与选中命中；Inspector 展示动作、来源、阻塞原因和已知路径。缺图、缺几何或错帧只列目标，历史截图不派发输入。收起后恢复默认地图，不显示候选边。

Studio 的 **File → Open Discovery Observation…** 在独立窗口打开 CLI 返回的 `data.overlay.observationPath`，每个 Flutter View 显示为一个可选页面。也可打开 P2 验收导出的 `discovery-observation.json`，保留同目录的 `discovery-frame.png`。选中页面后打开 Inspector 的 **Interaction layer**。点击画布热区或 Inspector 目标只修改 Studio 的选择。P2 的单次观察没有路径证据，显示 **No known path**。已知路径的展示由现有画布样例验证，项目级路径查询见 PF03。

2026-12-14 用 P2 真实 Flutter 导出的 800 × 600 截图和 14 个目标复测。原生窗口在平移和缩放后命中嵌套目标，显示 `tap`、`long-press` 和禁用目标的 `widget-binding` / `disabled`。回归测试覆盖视口裁剪、错帧、错 View、缺图、缺几何、退出及浏览视口恢复。Studio XCTest 34/34、原生框架治理 3/3、Harness 校验通过。

```sh
TEST_RUNNER_FLIWRIGHT_DISCOVERY_EVIDENCE=/path/to/p2-evidence \
  xcodebuild -project studio/macos/Studio.xcodeproj -scheme Studio \
  -configuration Debug -destination 'platform=macOS,arch=arm64' \
  -only-testing:StudioTests/CanvasRenderingTests/testLiveFlutterObservationHotspotWalkthrough test
```

## P3.5 · 发现质量回归

- [x] QA01 页面批准后重新计算待审依赖，按变更的前后语义版本合并观察证据。新旧两份 Flutter 样例各有 14 项待审，在临时目录模拟批准页面并重载，再次发现均保留 13 项交互，新增 0 项，投影包含 13 项交互。
- [x] QA02 预览检查同一对象的其他待审提案。存在竞争版本时返回 `project-conflict`，放弃冲突版本后重新预览。无关对象仍可单独审核。
- [x] QA03 真实样例去除 `TextButton` 内部点击、禁用 `Switch` 内部拖动和只读 `TextField` 内部滚动。独立嵌套目标保留点击和长按。
- [x] QA04 按控件所在的命名路由识别页面，单视图可回退到注入的路由。验证普通 `MaterialApp`、不同类型的 Key 和 macOS 双窗口。
- [x] QA05 `app discover` 接受 `--build-id`、`--scenario-id`、`--state-id` 描述当前运行环境。三项齐全时可建立布局比较基准。后续比较要求标识、视口、像素比、字号缩放、语言、亮度和键盘占用匹配。缺少标识时仍保存证据并发现新页面和交互。
- [x] QA06 同一观察重复保存复用相同 PNG，省略截图时保留已有引用，内容冲突时拒绝覆盖。截图 RPC 失败仍保存观察与 Overlay。
- [x] QA07 Studio 支持打开完整 CLI JSON，通过 `overlay.observationPath` 校验已保存的帧、视图、目标和相对截图引用。原始工件需保存在本机。
- [x] QA08 重叠热区按稳定身份、可用性、命中采样点距离和面积选择。Inspector 可直接选择列表中的其他目标。
- [x] QA09 Bridge 的动作适配与组件归属分别由 `discovery_actions.dart` 和 `discovery_ownership.dart` 负责。

回归入口包括 [Core 持久化](../../../packages/fliwright-core/tests/discovery-store.test.ts)、[审核契约](../../../packages/fliwright-core/tests/living-app-map.test.ts)、[CLI 降级](../../../packages/fliwright-cli/tests/app-discover.test.ts)、[Flutter 控件](../../../packages/fliwright-bridge/test/discovery_test.dart) 和 [Studio 热区](../../../studio/macos/Tests/CanvasRenderingTests.swift)。磁盘审核写入和中断恢复由 LM07 验收。

## P4 · 无头地图

- [ ] PF03 **用 CLI 建图和查询。** 在 ID10 后用带分叉、回环、缺图和未知结果的固定本地 Trace 验证 `map rebuild/summary/surfaces/path`。不启动设备、Studio 或模型，验证 D01–D03 的身份合并、已知路径和缺路径原因；重复导入与重建结果一致，候选不生成实际边。
- [ ] LM06 **实现校准和恢复。** 用 LM03 样例验收 `map status/changes/rebuild`。从项目定义、可用证据和本地裁决重建投影。重启、清缓存和重导入后待审项保留、已放弃项不复活，证据缺失时说明原因，历史测试结果不串用。
- [ ] LM07 **实现审核写入。** 用临时工作树验证 `map apply --dry-run`、匹配预览的批准与 `map discard`。覆盖依赖缺失、并发修改、切分支、冲突标记、路径越界、写入中断与恢复、重复请求和部分接受。只改批准文件，不动暂存区、引用或用户已有编辑。
- [ ] LM08 **实现 Git 语义对比与历史。** 用本地临时仓库验证 `map diff/history` 的工作树、共同祖先、两端提交和 Tag 比较，覆盖暂存、未暂存、未跟踪、改名、删除、无共同祖先及浅克隆。无需 checkout。复测 LM02 隔离、无 Git 降级和 Q05 的合并后引用校验。

## P5 · 无模型 Robot CLI

PF03、LM06 提供本地地图和增量校准后即可接入设备租约、具名场景和任务控制。LM07、LM08 可并行验收。Robot 黑盒验收关闭模型、禁用源码索引，覆盖无 Git 环境。

- [ ] ID11 **创建探索任务。** `explore start` 接收设备、具名 Scenario、范围、显式访问模式及预算，无 Prompt 默认 Robot；可按页面、目标或未覆盖分支继续。不接受历史坐标作为执行依据，未支持的策略或访问模式明确拒绝。
- [ ] ID12 **准备起点。** 获取设备租约并组装具名 `TestScenario`，登录态只用 `auth.seedLoggedIn`。非首页仅重放已记录本地路径并核验目标；缺路径请求补录，缺场景标记阻塞，不硬跳路由。
- [ ] ID13 **建立任务级队列。** 按 Surface、State、目标、动作、参数类别、场景、待验证分支去重。限制滚动、列表抽样、输入组合和单项重试；验证循环不膨胀，不同场景和未抽样实例不被误记为完成。
- [ ] ID14 **实现确定性排序。** 优先可达、低风险、未探索目标，先广度遍历 Tab 和菜单，再深入模块，最后补场景分支。收益相同按回放成本和稳定标识排序；固定输入多次生成相同顺序。
- [ ] ID15 **统一执行前检查。** 每步检查授权、风险、租约、步数、时间、费用和并发余量。只用测试数据，默认禁止真实交易、支付、发送及外部写入；未知风险等待确认。拒绝或租约失效时验证输入派发为零。
- [ ] ID16 **复检并执行单步。** 重定位、核对动作、启用、遮挡、视口和布局稳定性。滚动、展开、关闭遮挡分别调度并重新观察；重建、切页后废弃旧引用。仅走既有 Fliwright 输入链路，不直接调用回调。
- [ ] ID17 **记录操作结果。** 将前后观察、动作、起始状态和证据写入尝试与本地 Trace。区分跳转、弹层、原地变化、无可见变化和未知；仅有匹配证据才确认相应转移，未知结果先核对，不盲重试。
- [ ] ID18 **回溯与恢复。** 合并新目标，沿已知路径返回或重建场景。回放偏离时停在最后可信状态；暂停、人工接管或重连后先重新观察。验证恢复不重复上一次未确认操作。
- [ ] ID19 **报告停止原因。** 分别处理无可执行项、连续无新增达到阈值、预算耗尽和用户取消。按需显示进度、队列数、暂停与停止；结束时保留受阻、未尝试、待确认清单并释放租约，不宣称全覆盖。
- [ ] PF04 **贯通无头会话。** CLI 独立创建或显式连接会话，以 `explore status/pause/resume/stop` 控制长任务，`explore replay` 重放已记录路径。验证重复请求、竞争租约、断连后快照恢复、取消清理和会话丢失；控制命令不能排在整个漫游结束之后才生效。
- [ ] LM09 **定向刷新与增量探索。** `map refresh` 只读当前页。用 `explore start --scope impacted` 从黑盒观察生成关联页面、入口、出口、路径和场景的复查队列。验证目标不可达、范围不足、预算停止与租约失败均保留未复验对象，结果只进本机。
- [ ] ID20 **验收纯 Robot。** 不启动 Studio 或 Host，通过 CLI 用分叉、回环、懒列表、失效引用和危险动作场景验证 ID11–ID19、PF04、LM09。断言模型调用和源码读取均为零，危险动作未派发。记录不同预算及无新增阈值下的耗时、有效新增和停止原因，据此选择默认值。

## P6 · Studio 任务控制（独立集成）

- [ ] LM10 **跨端审核同一 Overlay。** CLI 发现，Studio 选择部分变更，预览并批准。交换客户端重复操作。模拟另一端先应用、手动编辑和分支切换，旧 `previewId` 必须失效，保留未审项，检查打开历史不切换工作树。
- [ ] PF05 **验证跨端单一执行。** ID20 后，CLI 启动、Studio 连接并暂停，同一会话由 CLI 恢复、Studio 取消；再反向发起。核对运行标识、事件顺序、设备租约、地图写入及证据。断开预览、丢事件或重连不重复派发，Host 不为每步启动新 CLI。

## P7 · 白盒候选与分支关联

前置：ID20 通过，不依赖 PF05。先验收 CLI，源码只扩充候选，不提供设备坐标，也不替代运行时复检。

- [ ] ID21 **隔离访问范围。** `discover index`、`app discover` 和 `explore start` 共用检查，项目信任且本任务明确选择白盒后才启动分析。切换模式新建任务上下文，隔离目录、队列与缓存；未授权时验证分析器未启动。
- [ ] ID22 **分析组件声明。** 用 Dart Analyzer 解析项目内组件实例、命名参数、回调引用及可追踪的包装参数转发。保留相对路径、符号、调用位置、版本和依据；验证不执行业务代码，行号不单独充当 ID。
- [ ] ID23 **提取分支候选。** 覆盖条件构建、回调启用、导航、弹窗、菜单和状态修改。动态路由、远端配置及不可解析调用保留未知；工作树与运行构建不对应时显示版本不确定。
- [ ] ID24 **关联候选与观察。** 按 ID08 关联不同列表实例，运行时禁用优先；歧义保留双方证据。源码独有候选仅请求前置场景，不直接派发。白盒 CLI 返回源码依据与待验证条件，不把缺席当作分支不存在。
- [ ] ID25 **验证一个热区两条分支。** 对 `AssetCard.onTap` 使用下表的固定场景，分别核对交互目录、队列、Trace 和实际转移；仅到达入口，不提交提现。保留这组记录给 ID30 复测。
- [ ] LM11 **白盒变更影响分析。** `map impact --base main --mode whitebox` 通过 Git Diff 和 Dart Analyzer 追踪共享组件、路由和条件对页面、路径及测试的直接、间接或未知影响。验证定向复查不自动执行、不据此跳过必跑测试。黑盒不读取这些依赖或推荐。
- [ ] ID26 **验证白盒转黑盒。** 先运行白盒，再在同项目新建黑盒任务，对比全新黑盒基线。检查源码标记、位置、派生分支与 LM11 结果未进入目录、Overlay、历史投影、队列、CLI 输出、提示词、模型上下文或统计分母。用测试替身捕获出站数据。

| ID25 固定白盒目录 | 有效目标 | 已执行动作 | 有证据的已知分支 | 应观察到的结果 |
| --- | --- | --- | --- | --- |
| 仅认证场景运行成功 | 1/1 | 1/1 | 1/2 | 仅提现入口有实际转移 |
| 未认证场景缺失 | 1/1 | 1/1 | 1/2 | 提示缺少场景，保留另一候选 |
| 补齐未认证场景后重定位并执行 | 1/1 | 1/1 | 2/2 | 新增认证入口转移；三种情况下均无测试通过记录 |

## P8 · Hybrid、Agent 与覆盖报告

前置：ID26 通过。Gateway 与 C05 共用授权规则，报告复用 PF03 的本地索引。只有 ID32 要求原生客户端。

- [ ] ID27 **限制建议输入与输出。** 优先传结构化目录，截图和结果须授权并脱敏。建议可包含业务名称、表单测试值、功能分组、自绘疑点和所需场景，附来源及证据；修订分组不改变目标身份。
- [ ] ID28 **复用调度入口。** Robot 不调模型，Hybrid 仅规则不足时求助，Agent 建议也经过 ID15–ID16。模拟超时、不可用和视觉误判，验证规则发现仍可用，模型不能直接操作设备、放宽权限或标记已验证。复跑 ID26。
- [ ] ID29 **固定统计口径。** 按项目版本、黑白盒、范围、场景集合和目录快照分组。页面计实际访问，目标计有效交互，动作按类型与参数类别区分，分支和状态计匹配结果；只有本地确定性测试通过才能记 `locally-verified`。
- [ ] ID30 **输出覆盖明细。** `map coverage --json` 复测 ID25 的分子与分母；受阻项留在已知集合，不可枚举项单列，空分母明确“暂无基准”，口径不同禁止直接比较。未覆盖项返回可查询的阻塞证据或继续探索所需的目标引用。
- [ ] ID31 **验证存储与重建。** 项目地图只存已审定义和必要摘要，完整证据留在 runs/artifacts。检查项目文件不含临时引用、私有设备信息、凭据或真实输入。重复导入同一 Trace、删除派生缓存并重建，计数不变且证据可追溯。
- [ ] LM12 **验证分版本报告。** 用两版地图和不同场景对照 `map status/coverage`，分别报告待复验、疑似移除、已下线、待审变化和测试影响。核对旧版结果可追溯、缺席不缩小分母、应用提案不标记通过，非 macOS 复跑无 Git 和双工作树样例。
- [ ] PF06 **无头端到端验收。** ID31 后通过 CLI 在无 Studio 环境完成发现、探索、路径重放、覆盖与证据查询。扩展 `generate-test` 从已记录路径生成候选，拒绝 Diff 不写文件，批准后以 `run` 分别验证失败和通过的结果。无断言的探索不能标记已验证。至少在非 macOS 环境复跑离线契约、地图及设备能力缺失用例。
- [ ] ID32 **跨端一致性验收。** ID09、PF05、PF06、LM10、LM12 后，从空画布启动 Robot，查看热区，从未覆盖分支切换场景继续探索，再查看证据、重放或生成候选断言。比对 CLI 与 Studio 的目标、阻塞、实际转移、待审差异、覆盖与测试判定。检查白盒 Inspector 依据、黑盒隔离、模型离线、无假导航边。断开 Cloud 仍可完成，地图不经 Cloud 读写或上传。

## 后续扩展（不阻塞 P0–P8）

- [ ] LM13 **三方合并预览。** 基于 Base、Ours、Theirs 对独立修改提出合并建议。删除与修改、互斥路径和身份冲突交人工裁决，复用 LM07 写入流程，不安装 Git Hook 或 Merge Driver。
- [ ] LM14 **GitLab MR 变更报告。** 用 CLI 输出可脱敏审查的语义变化、潜在测试影响、已验证项和未知项，验证缺基线与缺证据时的提示。无需 Cloud，不自动发布。
