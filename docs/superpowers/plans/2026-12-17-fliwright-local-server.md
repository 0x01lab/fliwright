# Fliwright 本地共享 Server 迁移与验收

2026-12-17 · [架构设计](../specs/2026-12-17-fliwright-local-server.md)的实施提案。以下项目待实现。先证明三端能共享一项真实任务，再迁移需要持久连接和工件发布的操作。

[RPC v1 契约](../specs/2026-12-17-fliwright-local-server-api.md) · [入口迁移矩阵](../specs/2026-12-17-fliwright-local-server-migration.md) · [分发与升级](../specs/2026-12-17-fliwright-local-server-distribution.md)

P0 先固化字段级 Schema 和跨语言样例，再验收安装副本与回滚。P1 至 P3 按入口矩阵逐行验收，P3a 至 P3d 是 P3 内部的切换批次。分项设计已补齐，实施项保留待办状态。

## 首轮进程验证记录

[集成测试](../../../packages/fliwright-cli/tests/shared-server.test.ts)从三个独立 Node 进程并发探测同一私有目录，核对握手返回的实例和 PID。使用固定 VM 启动真实 Explore Worker，暂停后强制终止 Server，重新连接并比较 Worker 控制文件，重发原启动请求，再恢复和取消。断言点击只发生一次，端点租约已释放。另检验协议不匹配、观察者控制、跨连接句柄、跨项目查询与过期运行 ID 均被拒绝。

先在仓库根目录运行 `pnpm --filter @fliwright/cli exec tsc`，再运行 `pnpm --filter @fliwright/cli exec vitest run tests/shared-server.test.ts tests/session-ipc.test.ts`。原型仅供 Unix 本地进程验证。启动目录由调用者传入，控制权限由测试客户端选择，Server 按请求读取 Worker 快照。尚需落实产品级授权、控制权转移、事件推送、保留会话的空闲策略与三端接入。启动进程在持锁期异常退出时，等待方会超时报错，仍需实现锁归属核对和恢复。以下阶段仍按完整验收标准追踪。

## P0 · 单实例和协议

- [ ] 固定现有 CLI 的 JSON 输出、错误码和退出码样例，记录 Studio、VS Code 对应操作的输入与结果。整理现有命令对本地文件、设备、会话和运行进程的依赖。
- [ ] 确定 Protocol、Client、Server 的发布与打包路径。新增包和导入前更新仓库依赖方向及技术栈声明。CLI、编辑器及 Studio 各自从干净安装启动，不依赖 monorepo 中的相对路径。
- [ ] 建立 TypeScript 和 Swift 共读的握手、项目打开、订阅、错误和断线样例。覆盖拆分 UTF-8、连续帧、乱序响应、超限、慢订阅者和缺失能力。
- [ ] 实现发现、排他启动、状态查询和空闲退出。模拟三个客户端并发冷启动、启动者中途退出、旧入口残留、协议不兼容及服务繁忙时停止。

通过条件是三端只观察到一个实例 ID，旧进程不能删除新入口，错误版本不会抢占服务。未打开项目时无项目代码被加载，`status` 不产生新进程。

## P1 · Explore 贯穿三端

- [ ] 复用现有 Worker 的控制协议与 Robot 快照。先在已有 CLI 包内提取独立执行入口，与 CLI 输出层解耦，再移入 Server 执行模块。Server 和 Client 的依赖图不得形成环。
- [ ] 让 CLI 发起探索、Studio 暂停、VS Code 查看并接管。复用 [Studio 固定 VM](../../../packages/fliwright-cli/tests/studio-robot-vm.mjs) 和[跨端测试](../../../studio/macos/Tests/ProjectRuntimeTests.swift)，加入并发认领、旧控制请求及重复提交。
- [ ] 分别终止客户端、Server 和 Worker。核对实例 ID、Worker 代次、任务和运行 ID、最后序号、动作计数与租约。另测不兼容 Worker 及索引丢失后从已授权项目重建。
- [ ] 验证同一项目两个连接权限不同、工作树别名、两个 worktree、分支切换及撤销权限。未获授权的连接无法通过枚举、事件或工件读取其他任务。

通过条件是 Server 重启后能继续同一个存活任务，Worker 丢失时能识别不确定结果，真实执行动作计数与预期相同。使用不同设备时可并行，同一目标的写入无重叠。

## P2 · 录制与工件

本轮范围为 CLI 和 VS Code，Studio 和 Map 暂缓。已用 [安装版窗口联测](../../../packages/fliwright-vscode/tests/integration/suite/live.cjs) 验证真实 Flutter 点击、关闭录制面板、CLI 两次完成返回同一工件、重新打开面板显示选择器。联测使用单独的用户目录，在普通 VS Code 窗口确认 TDD 接管。执行周期中接管应失败，空闲后接管应排斥其他控制端，关闭面板后 CLI 在同一代运行时再次跑绿。

复现时先构建 CLI 和扩展，执行 `pnpm --dir packages/fliwright-vscode package`。启动 `examples/form_demo/lib/recording_fixture_main.dart`，将该进程的 WebSocket 地址仅通过环境变量 `FLIWRIGHT_RECORDING_FIXTURE_URL` 传给 `pnpm --dir packages/fliwright-vscode test:vsix`。不设置该变量时运行常规安装测试。

[固定 VM 回归](../../../packages/fliwright-cli/tests/shared-recording.test.ts)已覆盖独立连接订阅、断开后认领、并发完成、CLI 进程接管、取消、删除索引和回执、截断 Flow、跨项目读取以及编辑版本冲突。测试通过模拟连接分别扮演编辑器和观察者，实际 CLI 进程执行 recording.finish。[中断回归](../../../packages/fliwright-cli/tests/recording-faults.test.ts) 单独覆盖故障注入。真实设备断开和物理磁盘耗尽未在窗口联测中触发。

- [ ] 将 Studio 和 VS Code 的录制生命周期迁到会话 Worker。区分完成、取消、超时、磁盘不足和设备断开，所有路径都记录证据完整性和租约状态。
- [ ] 验证 VS Code 开始、Studio 观察、关窗、CLI 停止。分别在停止前、停止后、工件发布后和回执写入后中断进程，再按原操作 ID 查询。
- [ ] 模拟两个客户端同时停止、旧控制者迟到、同一键不同输入、授权撤销和订阅积压。检查已发布工件引用、内容摘要与重复通知。

通过条件是每个成功任务只有一份可核验的 Flow。失败任务有明确的未完成原因，读不到其他工作树的证据。固定 VM 验收后再用真实 Flutter Bridge 核对录制、释放及重连。

## P3 · 其他能力分批切换

当前 CLI 通过共享服务执行设备枚举、App 检查、截图、部分场景和 Mock 操作、测试和脚本、报告、部分 App Map 与 Flow 操作。Studio 已接入共享录制、探测、截图、HTTP 与 WebSocket 规则和表单。VS Code 已接入共享录制与截图。固定 VM 回归已覆盖截图引用和摘要、会话占用、WebSocket 规则跨连接读取、配置版本冲突、空目录测试收集、无效运行目标的退出码和重复提交。其余入口仍以迁移矩阵为准，尚未完成三端逐行验收。

| 迁移批次 | 需要证明的行为 |
| --- | --- |
| 设备、探测、截图 | 三端看到相同占用。仅知道 VM 地址时明确标注端点范围。大图按引用读取 |
| HTTP / WebSocket Mock、表单 | 修改后其他端收到变化通知。重新连接后向实际目标核对规则，旧配置提交失败 |
| 测试发现、测试运行、脚本 | 保持单用例选择、实际工具链、进度、取消、退出码与工件。子进程退出后回收占用 |
| App Map、资源和 Agent | 保留预览、审批、白盒和外发权限。切换分支后无法批准旧内容 |
| 打包和清理 | 删除已迁移的直连和旧 Host 路径。验证无全局 CLI 的 Studio 安装、远程工作区及 CI 隔离目录 |

每批在固定输入下比较旧版基线、CLI 结构化结果、VS Code 结果与 Swift 解码结果。允许表现形式不同，业务状态、拒绝原因、动作次数和工件应一致。出现回归时停止扩大迁移范围。待活动任务结束后回退匹配版本的安装包，禁止运行中自动切换执行者。

## 验证与测量

包结构调整后运行 `node scripts/verify-harness.mjs`，依赖变化后执行 `pnpm install`，再执行 `pnpm build`、`pnpm test`、`pnpm lint` 和 macOS `ProjectRuntimeTests`。涉及 Bridge 联调时使用真实 VM Service 跑 smoke。稳定实现后按仓库流程重新生成受影响的功能文档。

在相同主机及固定项目下比较迁移前后的冷启动、热请求和事件到达延迟，分别记录中位数及 P95。测量空闲、单任务、三端订阅同一任务和两个设备并行时的进程数、总驻留内存、轮询次数、恢复耗时及退出后的残留资源。发布报告注明样本数、工具版本、模拟或真实设备和失败样本。首轮以实测确定超时与预算，任何重复动作、越权读取、双重占用或无法释放的租约都阻止该批次发布。
