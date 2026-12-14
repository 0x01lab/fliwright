# Fliwright Studio 开发入口

Studio 是 Fliwright 的 macOS 原生测试工作台。平台能力按 CLI First 交付，不依赖 Studio。打开项目先看到 App Map；离线地图演示只验证浏览、选择、属性和返回原视口，不替代 CLI 验收。

## 新对话从这里开始

先读仓库 [AGENTS.md](../../AGENTS.md)，再从下表选一个任务包，按包内编号查对应 TODO 和验收要求。涉及界面时看[画布规范](DESIGN.md)，涉及模块交接时看[架构](ARCHITECTURE.md)和[接口约定](CONTRACTS.md)。[决策记录](DECISIONS.md)区分已确认事项与工程提案。

| 任务包 | 首次交付 | 可以开始的条件 |
| --- | --- | --- |
| [01 Architecture](tasks/01-architecture.md) | 原生工程、Host 边界、共享样例约定 | 从 B01 开始 |
| [02 App Shell](tasks/02-app-shell.md) | 项目窗口、资源树、动态检查器 | 01 提供原生入口与选择接口 |
| [03 Canvas Engine](tasks/03-canvas-engine.md) | 固定地图、Metal 渲染与手势 | 01 提供画布接口，与 02 并行 |
| [04 Runtime Host](tasks/04-runtime-host.md) | 共享任务契约、进程、IPC、项目信任与文件索引 | 平台契约独立先行，Studio 适配基于 01 |
| [05 Device](tasks/05-device.md) | 能力实测、设备状态、单设备预览 | 平台实测可先行，联调用 04 的任务事件 |
| [06 Tests](tasks/06-tests.md) | 一条本地 Vitest 和失败证据 | 04、05 提供可信项目和空闲设备 |
| [07 App Map](tasks/07-app-map.md) | 只读发现 CLI、无头地图、原生热区 | 平台不依赖画布，P2 后与 03 联调 |
| [08 Agent](tasks/08-agent.md) | Robot CLI、受控探索、接管与问题审核 | PF03、LM06 后开展无头漫游，P5 后与 04 联调 |
| [09 Cloud](tasks/09-cloud.md) | 回归与报告、本地复现 | 复现依赖 06，读取报告独立于地图 |

## 任务与交接

- [产品需求](../superpowers/specs/2026-12-13-fliwright-studio-prd.md)定义范围和版本。[总 TODO](../superpowers/plans/2026-12-13-fliwright-studio-todos.md)记录 53 项主任务、问题和验收。任务包只引用编号。
- [平台交互发现设计](../superpowers/specs/2026-12-13-studio-interaction-discovery-engine.md)与[专项 TODO](../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md)保留 ID01–ID32，新增 PF01–PF06。平台先验收 P2 发现、P4 地图、P5 Robot、P7 白盒和 P8 无头闭环；P3 热区与 P6 跨端控制不阻塞平台，ID32 最终比对两端。
- [Living App Map 与 Git](../superpowers/specs/2026-12-14-living-app-map-and-git.md) 对应专项 LM01–LM14。P0 由 04、07 定义增量与审核契约。P4 先验收无头审核和 Git 历史，P6 接入跨端审核。三方合并与 MR 报告留作后续扩展。
- 02 与 03 合作完成 A01–A07。03 提供带命中测试的画布，02 装入项目窗口并回交两态截图。这个演示可在 Host、模拟器、模型和 Cloud 全部离线时运行。
- 各开发对话按包内路径分工，测试随对应实现。主控对话汇总交接记录、处理接口变更、将验收证据写回对应清单，避免多个对话同时改同一行。新 worktree 只包含 Git 中可见的基线，分开工作前核对其能读取本入口、任务包和两张图。未提交时可在当前工作区按路径分工。

### 可复制的开场任务

> 请阅读 AGENTS.md、docs/studio/README.md 和 docs/studio/tasks/01-architecture.md，执行 01 的首次交付。以离线画布可独立构建为第一目标。核对待审边界，说明可并行的模块、验证结果和未解决问题。保留原有工作区改动。

### 每次交接记录

```text
任务包与本次编号
已交付行为和改动路径
接口变化与受影响的其他任务包
验证命令、结果、截图或可复现步骤
未验证项、阻塞原因、下一步可接手的编号
```
