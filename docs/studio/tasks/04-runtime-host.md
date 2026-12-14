# 04 · Runtime Host 与项目环境

主责编号 `B02` `B03` `B04` `Q03` `PF01` `PF05` `LM02` `LM07`

接收 01 的工程清单和协议样例。负责 Swift `Runtime/`、Host 入口及 `ipc/`、`projects/`、`tasks/`、`artifacts/`，路径前缀见[架构](../ARCHITECTURE.md)。以[接口 §2](../CONTRACTS.md)为联调起点。

## 首次交付

1. 按[专项清单](../../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md) PF01 先交付独立于 IPC 的共享任务契约与样例，再贯通 Coordinator 与 Host 的启动、握手、任务事件和退出。用固定任务验证暂停、恢复、取消、丢失事件与重连。协商能力缺失时向 Shell 返回可解释状态。
2. 完成 Q03 的引导与授权方案评估。分层检测环境，验证未信任项目只读检查、用户拒绝、安装失败恢复及包管理器来源。
3. P0 按 [Living App Map 设计](../../superpowers/specs/2026-12-14-living-app-map-and-git.md) 为 LM02 提供工作树、基线与模式隔离样例，交给 07 固定预览契约。B04 接入外部变更监听，验证切分支、迟到事件和清缓存后待审内容完整。

## 验收与交接

P4 在共享 Runtime 完成 LM07，CLI 先验证选择、预览、批准、过期拒绝、跨进程串行写入与中断恢复。对照原有编辑和暂存区，确认只有批准的文件发生预期变化。P6 把同一流程交给 07 验收 LM10。

Swift 和 TypeScript 用同一事件样例覆盖乱序、重复、快照恢复和过期运行 ID。将任务通道与工件读取交给 05–09。核验 IPC 中没有实时画面，任务恢复不会重复执行未确认动作。内置 Node 打包结果回交 01。

与 08 对接 PF04 的无头会话。ID20 通过后执行 PF05：CLI 和 Studio 交替发起、连接和控制同一任务，确保只有一个执行者、一个设备租约和一份有序事件记录。Host 仅转接请求，不复制调度逻辑或为每次操作启动 CLI。
