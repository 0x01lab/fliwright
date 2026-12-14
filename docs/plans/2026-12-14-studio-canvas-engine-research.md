# Studio 画板性能与 Swift 绘图引擎调研

2026-12-14 · macOS App Map · 研究与原型验证，产品实现保持原样

**建议保留单个 MTKView 和现有 Metal 后端，先解决截图加载，再把画板拆成可复用的场景、渲染和编辑工具。** 对使用者暴露类似 LeaferJS 的可选中、可拖动、菜单请求等能力，内部借鉴 PixiJS 的分组和事件命中。通用程度先以能画出第二种对象为准，例如给地图添加一个本地便签，不需要修改 Metal 着色器或地图协议。

| 优先级 | 首先做什么 | 依据 |
| --- | --- | --- |
| P0 | 让未变截图和标题跨地图版本复用，按显示像素异步载入 | 2,048 节点下，仅改版本号的提交耗时为 51.62 ms。内容保证不变的缓存对照为 0.15 ms |
| P1 | 用统一命中顺序支持节点、多选拖拽和原生菜单 | 已复现重叠时点中底层卡片。万节点中拖 100 张卡片，局部几何计算 p95 约 0.04 ms |
| P2 | 缓存小地图底图，缩到全景时减少几何与排序工作 | 万节点局部浏览提交 p95 为 0.28 ms，适配全部后为 5.31 ms，后者已经只有一次 draw call |
| 暂缓 | 增加另一个绘制后端、发布独立 SDK | 当前场景中，换后端无法直接解决资源失效、编辑事务或菜单语义。待出现复杂矢量需求或第二个使用方再评估 |

## 先看现有画板的成本

[原有 A10 测试](../../studio/macos/Tests/CanvasRenderingTests.swift)与[交接记录](../studio/handoffs/03.md)验证了共享一张 Home 截图、局部可见的 2,048 节点缩放。新增实验直接编译工作区里的 Swift 源文件，扩大可见集，并区分缓存命中、不同图片、版本失效和全图绘制。以下均为本机测量。

### 同一条平移轨迹，改变纹理来源

Apple M5，16 GB，macOS 26.5.1，Xcode 26.6，Swift 6 模式、`-O -whole-module-optimization`。2,048 个页面和 2,047 条链式边，1024 × 760 逻辑点、2048 × 1520 BGRA 离屏目标，缩放 0.30。首帧可见 66 张卡片，每张显示约 132 × 258 像素，标题各异。

| 输入图片 | 冷帧提交 ms | 平移提交 p50 / p95 / p99 ms | 主绘制 GPU p95 ms | 平移新增解析次数 | 仅升版本提交 ms | Metal 采样峰值 MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 全部共享 440 × 840 | 34.11 | 0.103 / 0.128 / 0.194 | 0.342 | 0 | 19.48 | 38 |
| 视口内独立 440 × 840 | 79.61 | 0.120 / 4.440 / 5.005 | 0.337 | 60 | 51.62 | 183 |
| 视口内独立 165 × 315 | 53.68 | 0.118 / 0.163 / 0.313 | 0.509 | 6 | 36.90 | 65 |

**典型帧都很快，差距集中在新图进入视口的帧。** [CanvasTextures.fetch、finish、begin](../../studio/macos/Sources/Canvas/CanvasTextures.swift) 在主线程同步建纹理并生成 mipmap。超出 64 MiB 时只会淘汰当帧未用条目。66 张 440 × 840 的 RGBA 图片仅基础层就约 93 MiB，尚未计标题和 mipmap。短距离往返时，移出去的图很容易需要再次上传。65 或 183 MiB 是设备分配采样，不能直接代入缓存大小。

**版本失效是独立问题。** 页面、标题、图片字节都不变，只将 revision 从 1 改为 2，原逻辑重新获取 66 张截图，同时重建标题。实验副本保留同项目的缓存后，大图提交从 51.62 降至 0.153 ms，小图从 36.90 降至 0.108 ms，两组截图解析均归零。这个对照只对不变内容成立。当前 [MapSurface](../../studio/macos/Sources/StudioContracts/MapContracts.swift) 只有可选的 thumbnailRef，不能直接把版本检查删掉。共享单图时升版本仍花 19.48 ms，值得单独测标题生成。

### 局部浏览与全景需要不同的策略

| 场景 | 可见节点和边合计上限 | 最大绘制批次 | 提交 p95 / p99 ms | 主绘制 GPU p95 ms |
| --- | ---: | ---: | ---: | ---: |
| 2,048 节点局部平移，小图 | 116 | 9 | 0.163 / 0.313 | 0.509 |
| 10,000 节点局部平移，小图 | 116 | 9 | 0.280 / 0.411 | 0.352 |
| 同上，实验副本省去小地图 | 116 | 9 | 0.102 / 0.186 | 0.252 |
| 2,048 节点适配全部，重复绘制 | 4,095 | 1 | 0.877 / 1.049 | 1.634 |
| 10,000 节点适配全部，重复绘制 | 19,999 | 1 | 5.305 / 9.819 | 4.490 |

[CanvasRenderer.render](../../studio/macos/Sources/Canvas/CanvasRenderer.swift) 已把小于 32 逻辑点的非选中卡片简化为色块。全景实验没有加载截图，但每帧仍需查询、按字符串 ID 排序、变换、展开折线和上传实例。小地图在超过 160 节点时省略连线，仍遍历所有节点。去掉小地图的对照说明局部浏览有一定优化空间，不能由此推算全景各步骤的占比。建议先分段计时，再决定要不要改索引。

### 拖动需要重建多少数据

在原有 [CanvasLayout 和 CanvasEdge](../../studio/macos/Sources/Canvas/CanvasLayout.swift) 上做了几何原型。预先建立节点到边的邻接表，拖动开始时去重相邻边。每步从起始位置加总位移，仅创建变化的节点和折线。另一组将修改后的位置交给完整布局构造器，重建所有节点、连线与四叉树。每步断言两种方式得到的移动矩形和关联折线点完全一致。

| 10,000 节点链式图 | 关联边 | 完整布局 p95 ms | 局部预览 p95 ms |
| --- | ---: | ---: | ---: |
| 移动 1 个 | 2 | 4.87 | 0.005 |
| 移动 10 个 | 11 | 4.70 | 0.006 |
| 移动 100 个 | 101 | 5.72 | 0.037 |

这是两种拟实现路径的对照。当前 [MetalCanvas.mouseDragged](../../studio/macos/Sources/Canvas/MetalCanvas.swift) 已支持平移、框选和小地图定位，尚未移动元素。局部路径有意推迟空间索引更新，计时不含事件分发、绘制、命中或提交后的索引重建。高度连接的枢纽节点、避障路由和真实交互延迟仍需单测。

另一个可复现问题是重叠命中。把 a 和 b 放在同一矩形，绘制按 a、b 的顺序执行，中心点命中 a。原因是 `visible(in:)` 升序后，绘制按正序，`hit` 也从第一个候选开始。拖动允许重叠后，右键很可能作用在被盖住的卡片上。应先统一绘制与命中层次。

## 哪些机制值得借用

**渲染参考 PixiJS，编辑交互参考 LeaferJS，菜单沿用 AppKit。** 三者解决的问题不同，可以分别验证。

| 来源与核实结果 | 对 Studio 的启发 |
| --- | --- |
| [PixiJS v8 Render Groups](https://pixijs.com/8.x/guides/concepts/render-groups) 能复用结构稳定的子树绘制指令，将整组变换交给 GPU。官方也提醒过多分组会拖慢渲染。 | 把世界坐标下的卡片、连线与屏幕坐标下的控件分开。平移时复用仍可见的实例数据，只更新相机和进出视口的元素。分组不必对应离屏纹理，也不必每张卡建一组。 |
| [PixiJS v8.8.1 EventBoundary 源码](https://github.com/pixijs/pixijs/blob/v8.8.1/src/events/EventBoundary.ts#L472-L600) 在普通命中测试中先剪枝，再逆序遍历子节点，允许通过 `interactiveChildren` 跳过子树、通过 `hitArea` 限制命中范围。 | 一张卡片的截图、标题和阴影可合成一个语义目标。仅在检查模式开放截图内的热点。空间索引返回候选后，仍须按实际绘制层次从上至下精确命中。 |
| [LeaferJS DragEvent](https://www.leaferjs.com/ui/reference/event/ui/Drag.html) 区分开始、移动、结束与途经目标，提供增量、总位移和坐标转换。[Editor 插件](https://www.leaferjs.com/ui/plugin/in/editor/Editor.html) 将可编辑性、选择与工具扩展分开，建议在拖动开始和结束时记录历史。 | 允许可选中但不可移动的节点。移动工具持有起点、目标集与原始位置，按总位移更新预览，一轮多选拖动只生成一条可撤销命令。只有支持放置动作时，才额外查询途经目标。 |
| [LeaferJS PointerEvent](https://www.leaferjs.com/ui/reference/event/ui/Pointer.html) 将按下时的 `MENU` 与抬起后的 `MENU_TAP` 分开。[AppKit NSView.menu(for:)](https://developer.apple.com/documentation/appkit/nsview/menu%28for%3A%29) 可针对事件返回上下文菜单。 | 将右键建模为一次上下文请求。画板提供命中对象、选区和位置，宿主按可用命令生成原生菜单。选中后的常驻浮条也可复用同一命令列表，不要让两个鼠标阶段重复弹窗。 |

### 原生项目的取舍

- **ImageCanvas 最值得先看交互代码。** 它的 [AppKit 视图](https://github.com/viktorkpkn/ImageCanvas/blob/35a800339b7396685b72ef4f5990448a2fa15d8e/Sources/ImageCanvas/CanvasView.swift#L1040-L1141) 用起始帧和画板坐标差移动选区。右击已选图片保留多选，右击其他图片则先切换选择。[图片缓存](https://github.com/viktorkpkn/ImageCanvas/blob/35a800339b7396685b72ef4f5990448a2fa15d8e/Sources/ImageCanvas/ImageCache.swift#L5-L120) 按目标像素分档，异步生成缩略图并合并重复请求，缩放时回退到已有档。Studio 可复用这一策略，但冷缓存还需允许首张低清预览加载，GPU 纹理另按字节预算管理。
- **Vger 适合参考图元实现。** [Vger 的渲染说明](https://github.com/audulus/vger#how-it-works) 采用实例化四边形，在片元阶段求图形覆盖。Studio 的 [CanvasRenderer](../../studio/macos/Sources/Canvas/CanvasRenderer.swift) 已使用实例化四边形。若连线成为瓶颈，可单独比较解析曲线与现有分段绘制的 CPU 编码和 GPU 片元耗时。
- **Rasterizer 留给复杂矢量场景验证。** [项目基准与编辑说明](https://github.com/mindbrix/Rasterizer#performance) 中的 4.94 ms 是 M4 MacBook Air 上 2048 × 2048 的 Paris 30K 矢量文档测试，不能推算截图加载或拖动帧率。它支持原地更新变换、颜色和线宽，路径或可见性变化会重新准备场景。若引入 SVG、PDF 或复杂路径，再用同一组内容对照测试。
- **LabyrinthCanvas 可参考对象与手势的解耦。** [对象注册示例](https://github.com/penelopejordyn/Infinite_Canvas_Engine/blob/0673321da5a844f977f5e27659d1ec947634edf6/wiki/Objects-and-Gestures.md) 将命中、默认变换和自定义手势分开。[项目说明](https://github.com/penelopejordyn/Infinite_Canvas_Engine/tree/0673321da5a844f977f5e27659d1ec947634edf6) 将递归 5×5 坐标结构用于极深缩放，菜单与卡片留给宿主。该版本仓库树未见独立许可证文件，本次仅参考设计。常规 App Map 无需先引入递归坐标体系。

## 建议的引擎边界

先在 `studio/macos/Sources/Canvas/` 内提取职责，保留 [CanvasSurface](../../studio/macos/Sources/StudioContracts/MapContracts.swift) 作为应用入口，沿用 [Studio 分工](../studio/ARCHITECTURE.md) 和 [选择、请求、视口约定](../studio/CONTRACTS.md)。代码按需要拆文件，第一版只有一个 Metal 实现。

```text
MapSnapshot + 本地布局 ──→ MapSceneAdapter ──→ Scene（元素、顺序、索引、邻接表）
                                                  │
AppKit 输入 ──→ 命中与工具 ──→ 临时选区、拖动偏移 ────┤
                   │                              ↓
                   └→ 选择意图、命令、菜单请求     可见元素 + 相机 → 绘制列表 → Metal
                               ↓                                  ↑
                    Shell / Inspector / NSMenu            纹理缓存与异步加载
```

| 层 | 最小职责 | 对现有代码的改变 |
| --- | --- | --- |
| 地图适配 | 将页面组装成图片、标题与背景，将转移组装成连线。保留业务 ID 与元素 ID 的映射 | 从 CanvasLayout 分离页面网格和路由规则。MapSnapshot 继续只读 |
| 场景 | 每个元素有稳定 ID、父级、局部位置、边界、绘制顺序和交互能力。先支持组、矩形、图片、文字、折线 | 复用 Camera 和四叉树。只索引可交互的卡片组与独立连线，子图元默认委托给组 |
| 编辑器 | 管理指针会话、工具优先级、选择预览、撤销命令 | 从 MetalCanvas 提取状态机。已提交的选择仍由 ProjectShell 维护，避免两个选区互相同步 |
| 渲染 | 接收有序的可见绘制项、相机和资源句柄。维护实例批次和裁剪 | 将 Batch、Tile、纹理槽留在后端。逐步移出对 MapTransition、SelectionIntent 和检查器目标的判断 |
| 宿主 | 提供素材、按钮、菜单、键盘、辅助功能和业务命令 | 复用 [MapActions](../../studio/macos/Sources/Shell/MapActions.swift) 与 [ProjectShell](../../studio/macos/Sources/Shell/ProjectShell.swift)。引擎不直接调用设备或 Host |

**面向使用者的 API 草案**。下面只展示如何组合元素。独立布局状态保存用户移动后的位置。页面的图片、标题和阴影共同构成一个命中目标。

```swift
let page = scene.group(id: "page/product", frame: productFrame, zIndex: 10)
page.image(asset: previewKey, in: imageRect)
page.text("Product", in: titleRect)
page.interaction = [.selectable, .draggable, .contextMenu]

let route = scene.polyline(id: "edge/search-product", points: points, zIndex: 0)
route.interaction = [.selectable, .contextMenu]

editor.onMoveCommitted = { change in layoutHistory.apply(change) }
editor.onContextMenu = { hit in menuProvider.items(for: hit) }
```

引擎内的 `hit` 携带目标 ID、选区、世界坐标和视口坐标。地图适配层把结果转换成业务选择，再由宿主提供菜单描述。用便签验证复用时只需再组合矩形与文字、提供自己的动作，不给 MapSurface 塞入便签字段。

### 拖拽、选择和菜单怎样协同

1. **按下时决定目标。** 原生浮层先接收事件，其次是小地图、编辑手柄、可交互卡片、连线、背景。世界层使用同一套稳定的层级、zIndex 和插入序号正序绘制、逆序命中。卡片命中含标题，忽略阴影。连线沿用 6 视口点容差、距离和连续路径优先规则。
2. **区分点击和平移。** 沿用 3 逻辑点阈值，小于阈值抬起沿用点击和 Shift 路径扩选。Shift 拖动保留框选，空白拖动或按住空格拖动平移。超过阈值且目标可移动才开始拖动。拖已选卡片保留多选，未选卡片独立移动。首版只允许纯页面选区成组移动，混合选区明确禁用移动。
3. **预览只改局部。** 捕获指针、起始世界点、原始矩形、版本和关联边。每步使用 `camera.world(currentPoint) - startWorldPoint` 得到总位移。禁止因选中自动 reveal 或弹出检查器导致拖动中途改变视口。绘制和命中从静态索引候选中排除移动项及关联边，再合并临时几何，即使它们从视口外移入也能出现。选择工具条拖动时隐藏，松手后重新定位。
4. **松手一次提交。** 一次 Move 命令记录多元素的 before 和 after，支持撤销和重做。先在本地按项目和页面 ID 保存人工位置，优先级高于上次自动布局。现有 `previous?.nodes[id]?.frame ?? fixed[id]` 会遮蔽新的固定位置，须显式处理人工覆盖。后台重建索引期间继续显示预览，通过项目、地图版本和布局序号匹配后原子替换。失焦、Esc、换项目、外部版本改变时取消预览，不提交命令。仅移动布局不修改地图证据或触发截图失效。
5. **右键与快捷键共用动作。** 在 [NSView.menu(for:)](https://developer.apple.com/documentation/appkit/nsview/menu%28for%3A%29) 中同步取得当前命中结果。右击已选项保留多选，右击其他项切换选择并抑制自动定位，空白只给适配、撤销等画板动作。菜单、现有浮条、更多菜单和快捷键共享 ActionDescriptor。菜单打开时冻结 ActionContext，执行时调用现有 dispatch 复核请求、设备和选择，布局命令额外复核布局序号。保留禁用原因，隐藏不相关项。[键盘菜单](https://developer.apple.com/documentation/appkit/nsstandardkeybindingresponding/showcontextmenuforselection%28_%3A%29) 锚定当前选区。
6. **保持截图检查只读。** [InteractionLayer](../../studio/macos/Sources/Canvas/InteractionLayer.swift) 的匹配条件继续生效。检查模式下只允许查看热区，截图上的操作不会传给 Flutter。Esc 先关闭菜单，再取消拖动、退出检查层，最后清空选择，符合[现有设计](../studio/DESIGN.md)。

## 性能改造与验收顺序

### P0 · 让绘制路径只查现成资源

- **拆开版本。** 地图 revision 负责业务一致性，布局序号负责坐标，资源键使用项目、不可变内容标识和分辨率档。素材提供方暂时不能保证引用不可变时，优先给图片附内容版本或在导入时算摘要，无法确认时仍失效。标题按文案、字体、尺寸与外观复用。像素可复用时仍要单独绑定当前 CaptureFrame，避免把旧帧的热区当成新帧。
- **按屏幕像素加载。** 从卡片投影宽高和 drawable 比例求目标像素，取能覆盖目标的最小档，缩放边界加滞回。示例 165 × 315 只对应本次视口。文件来源可用 [Image I/O 缩略图限制](https://developer.apple.com/documentation/imageio/kcgimagesourcethumbnailmaxpixelsize)，已生成的 CGImage 可用 [MetalKit 异步创建纹理](https://developer.apple.com/documentation/metalkit/mtktextureloader/newtexture%28cgimage%3Aoptions%3Acompletionhandler%3A%29)。保留原图像素元数据，热区先映射到原图，再归一化投影到卡片，避免把原图的 toPixels 与缩略图尺寸混用。
- **限制首帧工作量。** 选中项优先，其次可见项，最后是移动方向上的预取。请求按键合并、限制并发，过期任务不覆盖新内容。无缓存先画占位，有低清档先复用，完成后合并触发重绘。标题同样避免在 render 中首次栅格化。活跃集合超过预算时优先降低非选中图清晰度，分开统计解码内存、纹理驻留和在途上传。
- **验收。** 不变资源升版本零重载，替换一张只更新相应资源，同引用改内容不得显示旧图。记录首次可见与清晰图就绪两项延迟。用真实独立 PNG 重跑往返、快速缩放、离开后返回和断续更新。建议本机相同平移轨迹下，提交 p95 先控制在 1 ms 内，并检查 p99 和画质。

### P1 · 用可测试的编辑操作提取引擎

先把重叠命中、多选拖动、反向拖动、跨视口移动、菜单上下文过期和撤销写成确定性测试。加入 1× / 2×、0.3× / 4× 缩放、选中时分栏变化、错帧热区和高连接度节点。保留 [Metal Golden 和整窗 walkthrough](../../studio/macos/Tests/CanvasRenderingTests.swift) 以及[现有手势测试](../../studio/macos/Tests/CanvasTests.swift)。首版目标为一次拖动只产生一条历史记录，移动过程零整图重建，取消恢复原坐标，右击不误触左键动作。

### P2 · 分开处理局部移动和全景

- **小地图**按布局、主题、尺寸和像素比例生成静态底图，选中标记和视口框逐帧叠加。先比较缓存前后 CPU 时间、额外显存与清晰度。
- **全景**先测查询、排序、折线展开、实例写入各自的耗时。预存稳定绘制顺序，世界坐标实例按空间块复用，相机变换放到顶点阶段。缩小时先省略不可辨识的圆角与箭头，再评估聚合重复连线，仍保留分叉、选中路径和相关页面。保持线宽、命中范围与缩放规则一致。
- **提交**仅在分配确实显著时把逐批 makeBuffer 改为[多帧缓冲复用](https://developer.apple.com/documentation/metal/synchronizing-cpu-and-gpu-work)，等 GPU 完成再回收。合并同一轮事件中的 needsDisplay 与显式 draw 请求，先核对选择时序。无变化时继续按需停绘。
- **整窗验收**用 Instruments 分开看 AppKit 输入、Shell 更新、主线程提交、GPU、实际呈现和卡顿。60 Hz 和 120 Hz 的单帧预算约 16.67 和 8.33 ms。离屏结果无法承诺实际刷新率。

## 如何复现与解读

配套实验包为 `studio/build/studio-canvas-probe-20261214.zip`，属于本地构建工件。包内含两个 Swift 探针、编译和汇总脚本、源码校验值、两轮各 50 份 CSV 与拖动记录（复跑数据在 verification 子目录）。解压到仓库根目录后运行 `bash studio/build/engine-research/reproduce.sh`。脚本只在构建目录内生成对照源码，不改应用。清理构建目录前请另存压缩包。

- **场景。** 32 列网格，页面顺序连接，视口中心 (5400, 4490)。预生成 128 张不同纯色 CGImage，每 16 列、8 行重复。本次局部视口内互不重复。共享组使用一张图。没有读取真实截图文件、解码 PNG、运行 SwiftUI、执行真实指针输入或呈现到屏幕。
- **统计。** 每种配置启动 5 次进程，每次测冷帧、120 帧左右平移、1 帧仅升版本。平移每帧 3 点，12 帧换向，全景组固定相机重复绘制。每轮分位数用最近秩，再取 5 轮中位数。冷帧指初始化和布局完成后的首次 render。提交为调用 render 到返回，含同步纹理工作。GPU 为返回的主命令缓冲时间，不能覆盖所有资源上传。每帧等待完成后再继续，未模拟多帧并行。内存取每帧完成后 currentAllocatedSize 的采样最大值。
- **几何。** 连续选择从索引 528 开始的页面，每步横纵各加 1 个世界单位，预热 5 次后测 120 次。完整布局输入已预备好，局部预览使用预先去重的关联边。额外用两个完全重叠的矩形验证选择顺序。
- **复跑波动。** 在独立目录解压重跑，大图平移提交 p95 为 4.54 ms，小图 0.13 ms，升版本大图 50.38 ms，保留缓存对照 0.14 ms。万节点拖动 100 项的全量与局部几何 p95 分别为 30.03 和 0.25 ms，较首轮明显波动。两轮一致支持优先优化失效范围和采用局部预览，不宜据此承诺固定倍数。
