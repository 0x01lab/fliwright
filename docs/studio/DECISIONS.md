# Studio 决策记录

2026-12-13，2026-12-14 修订。此页记录影响多个任务包的取舍。执行进度与证据统一放在[总 TODO](../superpowers/plans/2026-12-13-fliwright-studio-todos.md)和[专项 TODO](../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md)。

| 依据 | 决定 | 影响 |
| --- | --- | --- |
| 已确认的[两态视觉稿](DESIGN.md) | 项目默认打开地图，资源在左，右侧检查器和节点动作按选择出现 | 原先 Explore 二级地图、常驻轨迹和空检查器布局归档。运行、探索和 Flow 入口遵循同一显隐规则 |
| [PRD §17](../superpowers/specs/2026-12-13-fliwright-studio-prd.md) 与总 TODO | 提前用离线样例评审画布，v0.1 验证本地运行，v0.3 接入真实地图 | A 的原型截图只能证明界面行为，D 还需本地证据 |
| PRD §9、§16、§20 | CLI First，跨平台 Runtime 共享发现、探索、地图和测试语义 | 先以 CLI 独立验收，不依赖 Studio；同一任务只有一个执行会话 |
| PRD §16、§20 | SwiftUI、AppKit、Metal、本机 Node.js、随包 Server 与本地 socket | 原生界面处理窗口、绘制和输入，Host 适配共享能力，不逐步启动 CLI |
| [Living App Map 与 Git](../superpowers/specs/2026-12-14-living-app-map-and-git.md)、PRD §11–14 | Git 管理已审定义，Runtime 在仓库外保留分工作树的 Overlay 和证据 | P0 固定增量与审核契约。选择、预览并批准后才写工作树。清理缓存保留待审项，Cloud 与地图隔离 |
| [交互发现设计 §1–2](../superpowers/specs/2026-12-13-studio-interaction-discovery-engine.md) 与 C07 | 无目标描述时可启动 Robot，复杂任务推荐 Hybrid。黑盒和白盒单独选择 | 发现只读，Agent 建议由调度器复核，候选与实际转移分开保存 |

## 工程提案与待决项

2026-12-13 B01 采用[原生 Xcode App 与 XCTest 目标](ARCHITECTURE.md)和独立的私有 pnpm Host 包，离线目标可在仅有系统工具的 PATH 下构建。共享 [v1 JSON 与 JSONL](CONTRACTS.md) 让两端用同一数据回归，无需新增运行库。arm64 本地样包通过空 PATH 握手，详见 [01 交接](handoffs/01.md)。每项目 Host 实例及进程回收仍由 04 在 B03 验证。

| 待决编号 | 主责 | 决定所需证据 |
| --- | --- | --- |
| Q01、Q02 | 05 | iOS、Android 版本矩阵，预览与输入实测，能力缺失时的降级行为 |
| Q03 | 04 | 授权、拒绝、失败恢复和依赖来源展示 |
| Q04、Q05 | 07 与 04、08 协作 | 确定 Schema 发布与迁移范围，验证已选分片策略、双工作树隔离、审核冲突和重建 |
| Q06 | 08 | Provider 可用性、账户隔离、本机凭据存储及日志脱敏验证 |
