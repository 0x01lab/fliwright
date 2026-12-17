# Studio 技术架构

[PRD §16、§20](../superpowers/specs/2026-12-13-fliwright-studio-prd.md) 已确定原生 macOS 界面、Metal 和独立 Node Host。B01 已建立 Xcode 工程、Host 和共享样例。B03 已在 P6 验证项目窗口、常驻 Host 和独立会话 worker 的生命周期。

## 代码归属

原生工程放在 `studio/macos/`，表中的 Swift 路径相对于其 `Sources/`。Host 放在 `packages/fliwright-studio-host/`，TypeScript 路径相对于其 `src/`。两端测试分别放在 `Tests/` 和 `tests/` 中与源码对应的位置。表中 Host 路径只承载 Studio 适配；共享 TypeScript Runtime 和 Dart 能力在平台所属模块实现，CLI 与 Host 均可调用，不反向依赖 Studio。

| 模块与任务包 | 负责的状态和接口 | 向谁交付 |
| --- | --- | --- |
| 01 `StudioContracts/`、`studio/contracts/` | Swift 值类型、跨端消息示例和格式版本。工程清单、构建脚本和共享样例格式也由 01 协调 | 02、03 用同一组选择和场景类型，04 用同一份 IPC 样本 |
| 02 `StudioApp/`、`Shell/` | 应用装配、项目窗口、资源树、选择、浮层、Inspector、焦点和各工作面的返回位置 | 对接 03 的画布视图与各业务模块的详情和命令 |
| 03 `Canvas/` | AppKit 输入、布局、空间索引、相机、可见区域、Metal 绘制、命中和锚点 | 只向 02 发送选择意图与视口变化 |
| 04 `Runtime/`、Host 根入口及 `ipc/`、`projects/`、`tasks/`、`artifacts/` | Coordinator 管理进程、连接与授权界面，Host 转接共享项目信任、文件、任务事件、恢复和工件引用 | 为 05–09 提供共用的调用和任务通道 |
| 05 `Devices/`、Host `devices/` | 设备清单、占用与能力、预览窗口、输入路由和资源释放 | 为测试、重放和探索提供设备会话 |
| 06 `TestsWorkspace/`、Host `tests/` | 接入共享测试收集与执行，展示矩阵、源码定位和运行证据 | 提供本地测试结果、Trace 来源及复现入口 |
| 07 `AppMap/`、Host `map/`、`discovery/` | 请求平台地图投影、观察、路径、重放和覆盖结果 | 输出地图投影给 02/03，候选与证据给 08 |
| 08 `Explore/`、Host `explore/`、`agent/` | 提交场景、Persona、预算和控制请求，展示建议与 Finding 审核 | 接入共享探索任务，交给 06 验证草稿 |
| 09 `Cloud/`、Host `cloud/` | Cloud 客户端、报告与本地复现参数 | 仅在用户发起复现时交给 06 创建本地任务 |

## 运行边界

```text
项目窗口 (SwiftUI) ── 选择、视口、命令 ── AppKit + Metal 画布
     │                                   ↑ 截图纹理与地图投影
     ├── 原生预览视图 ← 原生帧流 ────────── 模拟器
     │                                   ↑ 设备会话
     └── Swift Coordinator ⇄ 本地 socket ⇄ Studio Host ── Cloud 客户端
                                              │
CLI / CI / Agent ──────────────────────────────┴→ 共享 Runtime
                                                  ├── 项目文件、地图索引、工件
                                                  └── 本地执行、探索、设备调度
```

P6 的本地项目窗口由 `ProjectRuntime` 管理一个常驻 Host。`HostConnection` 通过私有 Unix socket 协商能力。Host 调用共享会话 worker，窗口关闭时结束 Host 并保留后台任务，再次连接用任务 ID 拉取快照。设备占用以 worker 持有的租约为准。离线样例与独立观察窗口无需启动 Host。

### 画布链路

1. 样例提供者或 Host 交付带版本的页面和转移。Shell 持有当前选择，Canvas 接收只读投影。替换数据源后沿用相同的绘制和命中路径。
2. Canvas 后台线程计算布局和空间索引。AppKit 统一视口逻辑点与 Retina 像素。Metal 裁剪、批量绘制节点和连线，按需加载当前可见纹理。每个页面共用同一渲染视图。
3. 点击命中对象后由 Shell 更新选择并请求详情。画布返回锚点，Shell 定位原生工具条。平移与缩放留在本地渲染循环，Host 只处理领域请求。
4. 共享 Runtime 用本地观察及 Trace 增量校准 [Living App Map](../superpowers/specs/2026-12-14-living-app-map-and-git.md)，Host 转发版本化投影。地图布局与人工查看位置独立，增量变化保留原有页面位置。完整数据流见[交互发现设计](../superpowers/specs/2026-12-13-studio-interaction-discovery-engine.md)。

### 执行与存储

- CLI 与 Studio Host 使用同一套运行检查。信任确认前只做静态检查，授权、设备占用、预算和动作复检分别生效。一个可点击的 UI 入口本身不授予执行权限。
- 项目测试继续使用项目依赖和 `@fliwright/cli/run`。设备发现归 `@fliwright/devices`，原生控制归 `@fliwright/native`，Flutter 观察归 Bridge 及 Core。现有能力有缺口时回到所属模块评估。Host 只消费获准的公共入口。
- `.fliwright/app-map/` 存放经审核的 JSON 分片，Git 可选。完整日志、截图和视频沿用 runs/artifacts。Runtime 在仓库外按工作树、版本和访问模式隔离 Discovery Overlay。审核记录独立于显示缓存。
- Changes 分开显示 Git 基线到工作树的差异与本地发现。Swift 提交选择和预览确认，Runtime 校验版本、依赖及权限后写入。文件变化使旧预览失效。History 读取历史定义不 checkout，跨工作树设备租约仍互斥。
- Cloud 工作区只消费远端回归数据。用户请求本地复现时交接版本和运行参数，产生新的本地运行 ID。地图只接收此次本地采集的证据。

## 构建和交付

从仓库根目录执行。`Studio` 是 App target，模块名为 `StudioApp`。`StudioTests` 用 `@testable import StudioApp`。Xcode 同步 `Sources/` 和 `Tests/`，无需逐个添加 Swift 文件到工程。DerivedData 放在原生目录外，避免构建产物进入 Harness 源文件清单。

```sh
pnpm --filter @fliwright/studio-host... build
TEST_RUNNER_STUDIO_NODE="$(node -p 'process.execPath')" \
xcodebuild -project studio/macos/Studio.xcodeproj -scheme Studio -configuration Debug \
  -derivedDataPath studio/build/DerivedData -destination 'platform=macOS,arch=arm64' build test
open studio/build/DerivedData/Build/Products/Debug/Studio.app
```

离线入口读取应用包内的 `offline-map.json`。**File → Open Project…** 打开真实项目窗口，初始只读。Debug 可设置 `STUDIO_NODE` 与 `STUDIO_HOST` 指向 Node 可执行文件和已构建的 Host 入口。Release 固定使用包内运行时。[P6 验收记录](../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md#p6--studio-任务控制独立集成) 提供打包后联调命令。

```sh
pnpm --filter @fliwright/studio-host test
pnpm --filter @fliwright/studio-host lint
bash studio/scripts/package.sh
open studio/build/Studio.app
```

本地分发样包为 arm64 `studio/build/Studio.app`。脚本从开发机 `node` 的 `process.execPath` 或 `STUDIO_NODE` 取已签名的 macOS Node 26.3.0，附带发行版 `LICENSE`（可用 `STUDIO_NODE_LICENSE` 指定）。校验版本、架构和动态链接后构建 Host 及其依赖，在独立临时目录部署生产依赖，做 ad hoc 签名、深度校验和空 PATH 握手。发布前仍需 Developer ID 签名、公证及目标系统实测。

新增 Swift 文件或框架先更新 [framework.json](../../harness/stack/framework.json) 的 `nativeProjects["studio/macos"]`，包括测试。[dependency-rules.json](../../harness/architecture/dependency-rules.json) 允许 Host 调用 `@fliwright/core` 和 `@fliwright/cli`。P6 通过 `runAppMap` 与 `@fliwright/cli/capabilities/robot` 复用审批、发现和任务控制。新增运行依赖时同时核对跨包权限、清单、锁文件与生产依赖打包。修改 Host 源码或架构规则后运行 `node scripts/generate-harness-capabilities.mjs`，再运行 `node scripts/verify-harness.mjs`。
