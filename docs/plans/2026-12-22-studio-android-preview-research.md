# Studio Android 模拟器预览性能调研

2026-12-22 · 调研范围为本机 macOS 原生分屏、Android Emulator 和 ADB 镜像。目标是让画面和输入随每个设备独立运行，保留断开重连以及 App 完成编译前即可预览的体验。

**Android 模拟器已采用 gRPC + Metal。** 在这台 Mac 上，升级 Emulator 并使用宿主 GPU 带来了最大的帧率改善，替换画面传输和输入通道后首帧更快、长帧减少。

## Retina 画质与双屏瓶颈

使用 Fliwright Server 按 Studio 模式启动两台临时 AVD。Apple M5、16 GiB、Android Emulator 37.3.10、宿主 GPU、每台 1440 × 3120、560 dpi。保留用户原有工作负载，测试期间系统使用了约 24 至 30 GiB 交换空间。测试应用在 `onDraw` 中绘制连续滚动的条纹和文字，每次调用 `postInvalidateOnAnimation` 请求下一帧。使用真实 Studio Debug 窗口和嵌入画面，单屏与双屏每组各测 3 轮，每轮 6 秒。双屏测量前切换活动视图并检查输入目标、独立画面及 Metal 图层。这些数据不代表 Exio 业务界面。

原先的长边上限会把 472 × 1024 和 295 × 640 的流放大显示。新版根据设备画面在窗口中的实际占用和屏幕倍率计算需求，向上对齐到 128 像素，活动视图上限 2048，其他视图上限 1536。此次两屏均收到 708 × 1536 的画面。相同尺寸切换焦点沿用视频流，改变尺寸时等待 180 ms 后再订阅。Android 复用最多四个 IOSurface 对应的 Metal 纹理，独立视频队列中的通道转换不再拆分到多个 CPU 核心。

最终实现采用两种提交方式。单屏收到新帧立即提交。多屏使用各视图的 CADisplayLink，每次刷新只提交最新到达的一帧，没有新画面就暂停。点击和按键触发后短暂使用即时路径。以下数据均使用设备的原始分辨率和密度。

| 最终代码 | gRPC 收帧 FPS | Studio 提交 FPS | Metal 呈现 FPS | 呈现帧间隔 P95 | 快照耗时 P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 单屏 | 60.13 | 59.46 | 58.79 | 16.67 ms | 1.13 ms |
| 双屏活动侧 | 60.15 | 59.61 | 59.15 | 16.67 ms | 0.68 ms |
| 双屏另一侧 | 60.15 | 59.61 | 58.82 | 16.67 ms | 0.73 ms |

单屏呈现范围为 58.64 至 59.47 FPS，双屏为 58.78 至 59.50 FPS。双屏每轮各有 0 至 3 个呈现时间为零的回调。另一次双屏使用相同的刷新节奏时呈现为 51.48 / 55.98 FPS。系统负载和设备输出变化较大，仅靠这几轮顺序测试无法证明单项改动的增速或长时间稳定 60 FPS。未用重复帧填充到目标帧率。

另用 260 × 512 点的小窗口验证系统设置页输入。实际收到 472 × 1024 的画面，首帧一次观测为 167 ms。三轮往返滑动期间的 Studio 刷新回调为 31.28 / 33.03 / 39.98 FPS，包含滑动命令间隙。gRPC 拖动后约 134 ms 观测到首次更新，返回键成功退出设置页。这组数据未测 Metal 呈现 FPS。

### 对照与限制

以下为此前两屏均按帧到达立即提交的对照，设备保持原始分辨率。

| 显示模式 | gRPC 收帧 FPS | Studio 提交 FPS | Metal 呈现 FPS | 呈现帧间隔 P95 | 快照耗时 P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 单屏 | 60.07 | 59.91 | 59.10 | 16.67 ms | 0.56 ms |
| 双屏活动侧 | 58.15 | 57.48 | 43.49 | 66.96 ms | 0.73 ms |
| 双屏另一侧 | 57.98 | 57.48 | 44.15 | 62.58 ms | 0.72 ms |

每列独立取中位数。收帧率根据视频队列连续接收的有效消息序号差估算。快照计时包含池内选取、加锁、像素转换及解锁。提交与呈现口径见下文。单屏三轮实际呈现为 58.80、59.10、59.41 FPS。双屏两路的提交速率相近，第二轮各有 130 和 133 个 Metal 回调的呈现时间为零，第三轮只剩 14 和 15 个。两路会同时波动，无法由这些数据进一步区分窗口合成、调度与外部负载的贡献。

- 旧版单屏呈现中位数为 58.55 FPS。旧版双屏有一轮首尾像素相同，未通过动态画面断言。测试动画周期从 1000 ms 调到 1379 ms，避免与 6 秒采样窗口重合。未将失败的旧版双屏样本用于计算增幅。
- 另一次高负载双屏只收到 40.76 / 49.46 FPS，呈现为 27.62 / 39.10 FPS。仅在临时 AVD 上将逻辑尺寸和密度调整为 720 × 1560 和 280 dpi，保持 Studio 取帧尺寸不变，收帧达 56.61 / 56.10 FPS，呈现达 50.28 / 49.28 FPS。恢复原始设置后也出现了更高的收帧率，不能据此单独归因。产品不会修改 AVD 设置。

## Studio 无窗口启动对照（调整预览分辨率前）

Studio 通过 Fliwright Server 的 `simulators.boot` 启动 Android AVD。Server 按连接识别 Studio，在 Apple Silicon 上使用 `-no-window -gpu host -grpc-use-token`。其他客户端保留独立窗口。已经运行的模拟器需要关机后从 Studio 启动才能切换模式。

Apple M5、Emulator 37.3.10、同一台临时 AVD（1344 × 2992，硬件键盘开启），由同一个 Server 分别响应 Studio 和普通客户端的请求。两组的 SurfaceFlinger 都报告 Apple M5，模拟器日志均显示 Vulkan 使用 Metal。Studio Debug 单个活动画面为 459 × 1024，测试应用每个动画帧重绘滚动条纹。每组 3 轮，每轮 6 秒，逐列取中位数。窗口数只统计模拟器进程在 macOS 上可见的普通窗口。

| 启动模式 | 独立窗口数 | Studio 提交 FPS | Metal 呈现 FPS | 呈现间隔 P95 |
| --- | ---: | ---: | ---: | ---: |
| 带窗口 | 2 | 58.46 | 55.76 | 16.81 ms |
| 无窗口 | 0 | 56.30 | 46.98 | 50.00 ms |

无窗口模式消除了额外窗口，仍有硬件加速，本次未测出帧率提升。另一组关闭硬件键盘的测试受并发编译等负载影响，6 轮呈现帧率中位数分别为 34.03 和 10.73 FPS，单轮范围为 5.32 至 55.09 FPS。两组均为顺序采样，无法单独归因于启动参数。无窗口模式下，关闭硬件键盘时拖动有效，返回键检查两次失败。仅将临时 AVD 的 `hw.keyboard` 设为 `yes` 后重新启动，拖动与返回键检查均通过。

## Exio 单屏与双屏实测 · MMAP

**当前版本使用 gRPC + MMAP + Metal，实测未达到稳定 60 FPS。** 每个 Android 分屏单独创建 0600 权限的 POSIX 共享内存，以只读方式映射到 Studio。通过 [ImageTransport](../../studio/macos/Sources/Runtime/AndroidWire.swift) 在订阅时传入句柄。首个有效帧到达后取消命名，两个进程各自保留映射。取消、失败和切换分辨率时按订阅释放资源。输入连接保持独立。Apple Silicon 上用 37.3.10 验证，旧的 36.6.11 有已知 MMAP 缺陷，使用前需要升级。

模拟器可以随时改写共享像素区。[接收队列](../../studio/macos/Sources/Runtime/AndroidSimulator.swift)在帧通知到达时直接将 RGBA 转为池中的 BGRA IOSurface，仅传递最新一帧给主线程。已排队、正在显示和 GPU 仍在读取的表面都不能重用。这里保留一次 CPU 快照以缩短并发改写的风险窗口，协议没有提供读写栅栏，仍可能撕裂。459 × 1024 的活跃分屏每帧减少约 1.79 MiB 的 gRPC 像素载荷，287 × 640 的另一屏约 0.70 MiB。以上按画幅推算，未测进程总带宽或 CPU 节省。

### 测试条件与口径

- Apple M5，16 GiB，Android Emulator 37.3.10，Android 17 ARM64，宿主 GPU。主设备为 Pixel 10 Pro XL，临时第二台使用 Pixel 7 Pro 配置模板，均为 4 核、2048 MiB RAM、1344 × 2992、480 dpi、60 Hz。单屏时关闭第二台。两台运行相同的 Exio 1.2.1 (41) dev debug APK，验证主设备已安装 APK 与工作区构建产物的 SHA-256 一致。未修改 Exio 源码。
- 使用 [SimulatorPreviewTests](../../studio/macos/Tests/SimulatorPreviewTests.swift) 的 860 × 800 点 Debug 测试窗口，加载真实 AppRunGrid、设备视频流和 Metal 层。测试创建运行视图并模拟运行状态，App 在测量前已启动。测试期间切换 Active View 并检查两块独立画面。测量时主设备为活动视图，另一台为非活动视图。这里不计构建、安装或开机耗时。
- 每组预热后采样三轮，每轮 6 秒。每列独立取中位数。Android 列由每约 0.8 秒读取一次 SurfaceFlinger 对应 Exio SurfaceView 的 BLAST 图层延迟数据，按第二列有效时间戳去重并映射到主机采样区间估算。主客时钟对齐和采样边界存在误差。它描述的是应用图层输出，不等同 Flutter 内部帧耗时。
- 提交列统计 SimulatorFeed 刷新次数。呈现列仅计入 Metal drawable 的非零 presentedTime。P95 为有效时间戳相邻间隔的第 95 百分位，越小越好。未计入时间戳为零的回调，未用外部摄像机测屏幕。此指标无法区分所有合成、遮挡及调度因素。调试测试窗口、系统负载和动画阶段都会影响结果，尤其是这台机器测试期间存在明显的内存交换。

### Exio 未登录首页自动播放

| 通道与分屏 | Android FPS | Studio 提交 FPS | Metal 呈现 FPS | 呈现间隔 P95 |
| --- | ---: | ---: | ---: | ---: |
| 内联，单屏 | 35.15 | 35.15 | 8.98 | 360 ms |
| MMAP，单屏 | 39.90 | 39.23 | 21.47 | 167 ms |
| 内联，双屏活动 | 31.01 | 31.17 | 5.81 | 602 ms |
| MMAP，双屏活动 | 36.39 | 36.56 | 9.81 | 305 ms |
| 内联，双屏另一侧 | 32.23 | 31.90 | 11.46 | 404 ms |
| MMAP，双屏另一侧 | 33.73 | 33.73 | 9.47 | 417 ms |

两种传输都基本跟上了应用图层的输出。各次实验的 Android 源帧率本身也不同，不能把全部变化归因于 MMAP。双屏非活动侧的有效呈现次数还出现了下降。临时将逻辑分辨率和密度减半后，双屏提交为 26.65 / 32.55 FPS，呈现为 2.33 / 8.14 FPS，未观察到稳定改善。已恢复原值。额外对比了绑定界面事务和关闭显示同步的变体，均未稳定改善，正式版本沿用原有 Metal 呈现逻辑。

### Exio 首页轮播连续左右拖动

独立测试驱动对每台设备交替执行十次往返滑动，每个方向 900 ms，从 (1110, 1040) 滑到 (220, 1040) 再返回。双屏两台同时滑动。ADB 只在这些测试中产生一致负载，产品输入仍使用 gRPC。

| MMAP 测试 | Android FPS | 三轮提交 FPS | 三轮 Metal 呈现 FPS | 呈现间隔 P95 中位数 |
| --- | ---: | --- | --- | ---: |
| 单屏第一组 | 25.44 | 54.44 / 18.95 / 25.61 | 42.28 / 11.47 / 10.48 | 133 ms |
| 单屏复测 | 49.28 | 48.03 / 56.80 / 49.28 | 33.07 / 41.14 / 30.80 | 92 ms |
| 双屏活动 | 34.94 | 30.31 / 34.78 / 36.36 | 10.83 / 14.41 / 15.61 | 253 ms |
| 双屏另一侧 | 30.47 | 30.31 / 30.64 / 36.19 | 11.83 / 12.75 / 15.44 | 253 ms |

单屏六轮合并的提交中位数为 48.66 FPS，呈现中位数为 31.94 FPS。最好的六秒采样窗口平均提交 56.80 FPS，未稳定达到每 16.67 ms 呈现一帧。进一步定位时应在相同交互下分开分析 Exio 图层输出与 Mac 合成阶段的零时间戳，优先在低内存压力环境下用 Instruments Metal System Trace 复测。

### 复测方法

先在一台或两台 AVD 打开有持续动画的测试页面。给 StudioTests 设置 `STUDIO_ANDROID_ANIMATION=1`，并将 `STUDIO_ANDROID_SPLIT` 设为一个在线模拟器 serial 或以逗号分隔的两个 serial，最后一台为活动分屏。执行 `SimulatorPreviewTests/testAndroidSplitPreview`。使用 xcodebuild 时给环境变量加 `TEST_RUNNER_` 前缀。在日志中查找 `BENCH`，核对窗口可见性、非零呈现次数、提交率、P95 和每轮前后像素变化。应用图层数据和滑动驱动需另行采集。

### 系统设置页独立回归

在主设备还原原始分辨率、移除第二台 AVD 后，单独跑与上一版相同的系统设置页负载。MMAP 首帧一次观测为 196 ms，三轮提交为 31.82 / 51.41 / 50.94 FPS，提交间隔 P95 中位数为 34.86 ms。此处仅统计提交，与 Exio 的 Metal 呈现列不能直接比较。真实 gRPC 拖动和返回键验证通过。

## 上一版本的内联传输与基线

上一版本将 Android 预览切换到 [EmulatorController](../../studio/macos/Sources/Runtime/AndroidSimulator.swift)。[本机 HTTP/2 通道](../../studio/macos/Sources/Runtime/AndroidRPC.m)通过 macOS 自带 libcurl 分别发送 `streamScreenshot` 和 `streamInputEvent`。触控坐标按设备的物理屏幕和方向映射。画面使用 RGBA8888，Accelerate 将通道顺序转换为 BGRA，写入最多四块可复用的 IOSurface，交给 [Metal 显示层](../../studio/macos/Sources/Shell/SimulatorDisplay.swift)。该次对照使用内联传输。每个分屏只排队一张最新完整帧。活动与非活动分屏按面板大小申请图像，长边上限分别为 1024 和 640 像素，调整时保留当前画面、输入连接和运行组合。

### 同机对照

2026-12-22 在 Apple M5、16 GiB、macOS 26.5 的同一台 Pixel 10 Pro XL AVD（Android 17，ARM64，1344 × 2992）运行 [Studio 原生预览测试](../../studio/macos/Tests/SimulatorPreviewTests.swift)。截图流原始画幅为 458 × 1024 或 459 × 1024。启动的 AVD 已开机，测试窗口为 260 × 512 点，Debug 构建。没有将 Android 开机或 Flutter 编译时间算作首帧。

| 测试条件 | 三轮提交帧率 FPS | 帧率中位数 | 首帧 | 每轮 P95 帧间隔的中位数 |
| --- | --- | ---: | ---: | ---: |
| 36.6.11，Auto 实际为软件渲染，旧 ADB | 10.63 / 12.06 / 10.93 | 10.93 | 1337 ms | 258.3 ms |
| 37.3.10，Apple M5 宿主 GPU，旧 ADB | 33.34 / 34.43 / 35.61 | 34.43 | 985 ms | 51.0 ms |
| 37.3.10，Apple M5 宿主 GPU，最终 gRPC + Metal | 32.39 / 35.26 / 34.78 | 34.78 | 306 ms | 42.7 ms |

总帧率中位数约为原来的 3.18 倍，首帧时间下降约 77%，长帧间隔下降约 83%。SDK 和 GPU 模式一起变更，不能分离各自的贡献。固定新 SDK 和 GPU 后，最终 gRPC 和原 ADB 的帧率中位数接近，首帧和 P95 帧间隔更短。早期两轮 gRPC 构建分别测到 37.10、36.54 FPS 的中位数，首帧 347 和 180 ms。系统负载和暖机状态存在差异，每个条件只有一次首帧观测，不能承诺以上比例在其他项目上复现。

每轮由独立 ADB 测试驱动在系统设置页执行两次往返滑动，每个单向滑动设为 900 ms。统计 `SimulatorFeed.display` 调用原生视图刷新后的回调时间，含测试驱动命令间隙。这里衡量的是预览提交频率，不代表 Flutter 渲染 FPS、真实屏幕呈现频率或输入到显示延迟。产品预览与输入不使用 ADB 采集或注入。另用 gRPC 实测拖动和返回键，在两台真实 AVD 上验证两块独立 Metal 画面、Active View 切换、分辨率调整和启动状态变更时的视图复用。分屏测试采用模拟的 App 运行状态，未同时构建两个 Flutter App。

### 复测入口

- 在 Xcode 的 StudioTests 测试环境传入 `STUDIO_ANDROID_BENCH`（已解锁的测试 AVD serial）和 `STUDIO_ANDROID_ADB`（adb 绝对路径），运行 `SimulatorPreviewTests/testAndroidLivePreview`。该测试会打开系统设置、滚动并回到桌面，手势按上述 Pixel 屏幕尺寸设计。
- 设置 `STUDIO_ANDROID_SPLIT` 为逗号分隔的两个在线 AVD serial，运行 `SimulatorPreviewTests/testAndroidSplitPreview`。用 xcodebuild 时为这些测试变量加上 `TEST_RUNNER_` 前缀。
- 这次对照使用的 `-gpu host` 未写入用户 AVD 的永久配置。Apple Silicon 上新版本 Fliwright Server 在启动 AVD 时请求该模式和带认证的控制端点。外部启动且未提供可用认证控制端点的模拟器，需要从新版 Server 重新启动。API 37 下宿主 GPU 可能仅提供 GLES 3.0，依赖 GLES 3.1 的应用另需兼容性验证。

## 升级前的调研记录

以下内容记录实施前的技术选型和诊断，当前行为及验证结果见上文。

### Studio 原有路径

- 初次连接使用 `adb exec-out screencap -p` 获取 PNG 和屏幕尺寸。随后每台设备运行独立的 `adb shell -T screenrecord --size … --output-format=raw-frames -`，长边上限 1024。RGB24 像素经过 Guest 采集、ADB 和 pipe 进入 Swift。每帧重新分配 `Data` 和 `CGImage`，经 `CALayer.contents` 呈现。队列已只保留最新一帧，先前的传输与分配仍会发生。会话约每 180 秒重开一次。[采集][capture] · [流实现][android-stream] · [渲染][display]
- 输入使用常驻 ADB shell，移动事件会合并，命令串行等待确认。拖动时的等待可能来自输入注入，也可能来自画面采集和回显。建议分别量这两段。[输入队列][android-input]
- 画面传输与 Android Guest 渲染、宿主 CPU/GPU 和内存压力是不同的开销。切换采集方式可以改善显示和输入，App 本身的动画与编译仍依赖设备和宿主表现。

## 这台 Mac 的现场证据

本次取样仅查询运行中的 AVD 和传输能力。未重启设备、修改设置、发送手势或录屏。以下结果用于确定验证顺序，尚未做新旧传输的端到端对照。

| 检查项 | 结果和含义 |
| --- | --- |
| CPU 和系统 | Apple M5、16 GiB，macOS 26.5。Emulator 36.6.11，Pixel 10 Pro XL，Android 17、ARM64，1344 × 2992。运行时分配 4 个虚拟 CPU 和 4096 MiB RAM。`emulator -accel-check` 确认 Hypervisor.Framework 可用。采样时系统已使用约 23 GiB 交换空间，需要控制其他负载后重测。交换空间用量本身不能证明正在持续换页。 |
| 实际图形后端 | AVD 的 `config.ini` 为 `hw.gpu.mode=auto`，运行时 `hardware-qemu.ini` 为 `lavapipe`。`adb shell dumpsys SurfaceFlinger` 的 GLES 行显示 ANGLE 使用 SwiftShader。两者都是软件渲染，CPU 虚拟化可用不代表 GPU 加速生效。当前 [Server 启动参数][boot] 仅指定 AVD。[Google GPU 模式][google-accel] |
| 传输预算 | 按现有偶数取整逻辑，画面缩到 458 × 1024，每帧 1.34 MiB。持续变化时，30 或 60 帧每秒分别要传约 40.3 或 80.5 MiB/s，双路 60 帧约 161 MiB/s。以上是 RGB24 净载荷估算，未含额外拷贝。原始流提前断开时，当前实现会转为 PNG 截图轮询，每次截取另加 50 ms 等待，理论上限低于 20 帧每秒。[实现][android-stream] · [回退逻辑][capture] |
| ADB 对照 | 同一运行实例通过 `adb shell -T dd if=/dev/zero bs=65536 count=512` 输出到宿主空设备，计入进程启动的三轮吞吐分别为 98.3、81.0、34.7 MiB/s。常驻 shell 写命令并等单字节回执，预热后各 16 次，中位数为空命令 13.1 ms、`input help` 75.7 ms。前者是合成传输，后者是命令开销探针，均不能换算成实际帧率或点击延迟。 |

**版本选择。** Google 在 [37.2.12 修复列表][fixes] 标出 Apple Silicon 上 `streamScreenshot` 使用 MMAP 会崩溃或不写帧的问题，明确涉及本机的 36.6.11。不要在这个版本启用 MMAP。[37.3.10 稳定版][releases] 修复了 macOS App Nap 和进程调度引起的严重卡顿，增加 macOS 26 以上 Vulkan-on-Metal 驱动支持。建议优先在 37.3.10 或更新稳定版验证 `auto` 与 `-gpu host`，启动后复核实际 GLES/Vulkan 后端、Flutter 图形正确性与稳定性。升级不保证切到硬件渲染。下一代模拟器仍在预览，老 AVD 升级后可能继续使用经典引擎，应单独记录引擎版本。

## 从社区实测能推断什么

- [mobile-agent 的软件渲染测试][software]与本机一样出现了 Auto 选择 Lavapipe、GLES 报告 SwiftShader 的情况，持续拖动时 540 px 宽的画面流最高约 46 fps。[同项目的宿主 GPU 测试][hardware]在 M1 Max、64 GB、API 36 下，以 RGBA 和 MMAP 在 270、540、1080 px 三种宽度收到 60 fps。两次场景和实现有差异，不能将差值全部归于 GPU，也不能外推到本机 Flutter 分屏。
- [Kestrel 的对比实验][kestrel]显示，内联和共享内存分别约 56–60 和 57–60 fps，后者更多收益在 CPU 开销和帧到达时间。该团队保留了完整帧拷贝，避免异步读取时被下一帧改写。帧到达时间不含用户输入、应用绘制和物理显示延迟。
- [Baguette 的 macOS 实现][baguette]用共享映射接收 RGBA，再转换成 BGRA 的 IOSurface，接入现有模拟器显示层。实测消息从约 10 MB 变成 149 字节，像素仍然要写入映射。[SimDeck][simdeck]也通过 gRPC 采集 AVD 图像，为浏览器额外做视频编码。Studio 本机原生视图可以省掉这个编码环节。
- [Tapflow 的 scrcpy 试验][tapflow]在其 AVD 上只有软件 AVC 编码，持续动画时编码端达不到 30 fps。设备和镜像差异很大，Mac 支持硬解不代表模拟器里有硬编。

## 社区与官方方案

| 路线 | 能否原生嵌入 | 性能与边界 |
| --- | --- | --- |
| **Android Emulator gRPC** | 可以。每台 AVD 建立独立连接，订阅 `streamScreenshot`，按设备发送触控、鼠标、键盘事件。 | Android Studio 主线按面板像素尺寸请求 `RGB888`，直接消费逐帧 gRPC 消息并复用图像缓冲，避免 Guest 内 `screenrecord` 和 ADB 像素传输。适用于 Google Android Emulator。连接发现和鉴权、支持的 Emulator 版本及 SDK 兼容性需要验证。[Android Studio 实现][google-view] · [输入与帧协议][google-proto] |
| **gRPC + MMAP** | 可以。由客户端分配独立映射，gRPC 接收尺寸、序号与帧通知。 | Emulator 协议支持把像素写到共享内存或本地文件映射，回包可以省去像素。官方 Android Studio 此处使用 gRPC 内联 RGB 字节。协议提醒映射读写可能发生撕裂，GPU 读回与后续拷贝也仍可能存在。先在已修复的 Emulator 版本上测双流，再决定是否需要这项优化。[MMAP 定义][google-mmap] |
| **scrcpy server + VideoToolbox** | 可以。复用 device 端服务程序与 ADB 隧道，在 Studio 接收压缩帧和注入交互，画面仍由原生视图绘制。 | scrcpy 使用 Android MediaCodec 编码，默认 H.264，提供分辨率、最大帧率和码率选项。Mac 可试 `VTDecompressionSession` 输出像素缓冲，经 `CVMetalTextureCache` 送 Metal。低带宽有利于设备较多时传输，AVD 端编码成本、首帧和旋转恢复仍需测。官方 README 的 30–120 fps 和 35–70 ms 是项目公布的设备相关数据，尚无 Studio 对照数据。[scrcpy README][scrcpy-readme] · [视频配置][scrcpy-video] · [Apple 解码][apple-vt] · [Metal 纹理缓存][apple-metal] |
| **ws-scrcpy 或 ya-webadb** | 社区已实现自定义嵌入客户端。可以参考其设备会话、帧解析与输入映射。 | ws-scrcpy 针对浏览器转发和解码，适合做远端预览参考。当前本机分屏已具备原生渲染，原型可以直接测原生后端，减少 WebView 和中转进程。[ws-scrcpy][ws-scrcpy] · [ya-webadb 的 scrcpy 协议实现][ya-webadb] |

Android Studio 当前在设备发现信息里读取 gRPC 端口、证书和 token，并在调用时附带凭据。Studio 原型应遵循现有 Emulator 支持的鉴权方式，仅绑定回环地址，核对进程、AVD 和 ADB serial。先验证 Studio 管理的 AVD。其他工具已启动且没有可用认证端点的 AVD，其支持方式需要单独验证。[发现][google-catalog] · [凭据][google-controller] · [访问规则][google-access]

scrcpy 上游代码以 Apache-2.0 发布，服务端和客户端内部协议可以随版本变化。若集成应固定上游 release 和相应服务端工件，保留许可与适用声明，按版本测试包头、旋转和控制消息。截至检索时上游发布 v5.1，开发文档示例部分仍写 4.0，原型需直接核对选定版本的源码与测试。实测硬解前要检查 VideoToolbox 的 codec 支持和当前解码会话实际使用的方式。[发布版本][scrcpy-release] · [协议说明][scrcpy-develop] · [许可][scrcpy-license] · [硬解探测][apple-vt-hw]

## 与原生分屏的接合点

- **设备和画面分开管理**。保留现有 [AppRunGrid](../../studio/macos/Sources/Shell/AppRunGrid.swift)，按 AVD 身份和当前设备实例管理一条视频流。模拟器就绪时开始订阅，Flutter 的构建与重启只更新标题状态。点击任一分屏先激活该视图，触摸序列从按下到抬起固定给同一实例，保留只读限制。切换焦点不重新连接。
- **让面板决定渲染开销**。将 [SimulatorFeed](../../studio/macos/Sources/Shell/SimulatorDisplay.swift) 的逻辑屏幕尺寸和纹理像素尺寸分开。按面板实际像素申请帧，尺寸变化稳定后再重订阅。优先比较 RGB888 内联与 RGBA8888 纹理上传。现有 Metal 路径要求 BGRA，不能直接把 RGBA 当作 BGRA。未激活的可见分屏可降低请求尺寸，隐藏时暂停订阅。只在 Mac 端丢帧不会减少上游带宽。
- **无需嵌入外部窗口**。由 Studio 原生视图绘制帧。验证 Studio 自己启动的 AVD 是否可用无独立窗口模式，并核对是否仍然使用 GPU 加速。Google 正把独立界面从 Qt 迁往 Device Hub，避免依赖旧 Qt 窗口层级。[官方启动参数](https://developer.android.com/studio/run/emulator-commandline) · [界面迁移][releases]
- **实施成本**。当前 [框架清单](../../harness/stack/framework.json#L583) 未包含 Swift gRPC、Protobuf 和 VideoToolbox。先用独立验证程序确定协议、签名授权和性能。若纳入产品，明确依赖边界。每帧像素留在本机显示链路，避免经 Fliwright Server 的 JSON 通道转发。权限不足时说明原因，保留现有可用预览，不改变用户已有模拟器的启动或授权设置。

## 建议的原型和验收方式

1. 保持相同 AVD、系统镜像、App、动画场景和面板尺寸，记录当前 raw-frames 方案的首帧时间、点击到画面变化 P50/P95、滚动时实际显示帧率、卡顿、宿主 CPU、内存和 Guest 帧耗时。在 Emulator 原生窗口做同场景对照，以区分 Guest 卡顿与嵌入链路卡顿。先确认 Apple silicon 使用 ARM64 系统镜像、VM 加速可用，GPU 模式符合设备支持和实际表现。[Google 加速文档][google-accel]
2. 优先做 gRPC raw 原型。每台设备独立订阅，只保留最新完整帧并复用缓冲，输出尺寸跟随面板，先验证既有渲染层和直接输入。只给 Active View 路由交互，保留其他分屏画面。检查横竖屏坐标、重复连接、停止一个分屏不误关其他连接、以及 App 构建期间预览可用。
3. 在同一台 Mac 上用一台 AVD 和两台同规格 AVD 分别测单分屏和双分屏。再测静止、持续滚动和旋转三个场景。比较原生窗口、当前 Studio 和 gRPC，记录首帧、输入回显、稳态帧率和资源占用。若像素带宽或拷贝确为瓶颈，再比较 MMAP 与 scrcpy H.264 的同条件结果。主线选择以可复现的延迟、资源占用和兼容范围为准。

[boot]: ../../packages/fliwright-server/src/simulator-power.ts#L22
[fixes]: https://developer.android.com/studio/releases/fixed-bugs/emulator/37
[releases]: https://developer.android.com/studio/releases/emulator
[software]: https://github.com/gesposito/mobile-agent/blob/b9493c08d3cdeacfcb3c474ea860fed350ef6b30/docs/spikes/s7-emulator-grpc.md
[hardware]: https://github.com/gesposito/mobile-agent/blob/b9493c08d3cdeacfcb3c474ea860fed350ef6b30/docs/research/emulator-frames.md
[kestrel]: https://github.com/iamthehimansh/kestrel/blob/5250e2ba2ca5d9fbcbb8ad94e7aa1cc7534f6809/docs/research/experiment-ledger.md
[baguette]: https://github.com/tddworks/baguette/blob/e0a4cc4b5c04f90f55bdf63d44114aafd7611cf7/docs/features/android/design.md
[simdeck]: https://github.com/nativescript/simdeck/blob/2d7346b68a46ffd92c7353aac5ee6a5490fcbb03/docs/guide/video.md
[tapflow]: https://github.com/jo-duchan/tapflow/blob/d3d8191f96265561db896c82ee1ae958764a46c5/contributing/streaming-latency-log.md
[capture]: ../../studio/macos/Sources/Runtime/SimulatorCapture.swift#L19
[android-stream]: ../../studio/macos/Sources/Runtime/AndroidSimulator.swift#L68
[android-input]: ../../studio/macos/Sources/Runtime/AndroidSimulator.swift#L36
[display]: ../../studio/macos/Sources/Shell/SimulatorDisplay.swift#L183
[google-view]: https://android.googlesource.com/platform/tools/adt/idea/+/4b1de32eb3a2c0dfcbbaf03082f333b231b597cd/streaming/src/com/android/tools/idea/streaming/emulator/EmulatorView.kt#925
[google-proto]: https://android.googlesource.com/platform/prebuilts/android-emulator/+/bbe98768a47ce9166f768e791768ae5f066c04df/linux-x86_64/lib/emulator_controller.proto#86
[google-mmap]: https://android.googlesource.com/platform/prebuilts/android-emulator/+/bbe98768a47ce9166f768e791768ae5f066c04df/linux-x86_64/lib/emulator_controller.proto#931
[google-catalog]: https://android.googlesource.com/platform/tools/adt/idea/+/4b1de32eb3a2c0dfcbbaf03082f333b231b597cd/streaming/src/com/android/tools/idea/streaming/emulator/RunningEmulatorCatalog.kt#441
[google-controller]: https://android.googlesource.com/platform/tools/adt/idea/+/4b1de32eb3a2c0dfcbbaf03082f333b231b597cd/streaming/src/com/android/tools/idea/streaming/emulator/EmulatorController.kt#1802
[google-access]: https://android.googlesource.com/platform/prebuilts/android-emulator/+/bbe98768a47ce9166f768e791768ae5f066c04df/linux-x86_64/lib/emulator_access.json
[google-accel]: https://developer.android.com/studio/run/emulator-acceleration
[scrcpy-readme]: https://github.com/Genymobile/scrcpy/blob/v5.1/README.md#features
[scrcpy-video]: https://github.com/Genymobile/scrcpy/blob/v5.1/doc/video.md
[scrcpy-release]: https://github.com/Genymobile/scrcpy/releases/tag/v5.1
[scrcpy-develop]: https://github.com/Genymobile/scrcpy/blob/v5.1/doc/develop.md#protocol
[scrcpy-license]: https://github.com/Genymobile/scrcpy/blob/v5.1/LICENSE
[apple-vt]: https://developer.apple.com/documentation/videotoolbox/vtdecompressionsession
[apple-vt-hw]: https://developer.apple.com/documentation/videotoolbox/vtishardwaredecodesupported(_:)
[apple-metal]: https://developer.apple.com/documentation/corevideo/cvmetaltexturecache
[ws-scrcpy]: https://github.com/NetrisTV/ws-scrcpy
[ya-webadb]: https://github.com/yume-chan/ya-webadb/tree/main/libraries/scrcpy
