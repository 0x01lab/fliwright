# 08 · 探索、Agent 与人工审核

主责编号 `C05–C08` `D07–D09` `F01` `F04` `Q06` `ID11–ID20` `ID27–ID28` `ID32` `PF04` `LM09`

负责共享探索调度与 CLI 入口。Swift `Explore/` 与 Host `explore/`、`agent/` 只负责表单、控制、审核与请求转接。复用 04 的共享任务契约、平台设备会话和 07 的发现与地图结果，按[专项清单](../../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md)验收。

## 首次交付

2026-12-14 已完成 P5 黑盒 Robot 的无头验证。[CLI 会话测试](../../../packages/fliwright-cli/tests/explore.test.ts) 和 [Core 调度测试](../../../packages/fliwright-core/tests/robot-explorer.test.ts) 可独立运行。P6 已通过 [PF05 原生联调](../../../studio/macos/Tests/ProjectRuntimeTests.swift)。Explore 可从空图或选中页面提交任务，按 `taskId` 连接现有任务，查看授权、预算、尝试、证据引用与最后可信位置。待确认项需核对动作权限后以新任务继续。C08 继续跟踪人工接管与交还。

1. 以具名、组合的 `TestScenario` 准备环境，登录态使用 `auth.seedLoggedIn`。PF03、LM06 后即可开展 ID11–ID19、PF04 和 LM09。只读刷新不导航，定向复查仍须授权，结果进入本地 Overlay。ID20 在无 Git、无模型、无 Studio 的黑盒环境通过 CLI 验证顺序、预算、复检、暂停、恢复、回溯和停止报告。Robot 不等待 Q06。
2. ID20 后接入 C07、C08，空图选设备、场景、范围和访问模式，策略按能力开放。与 04 按 PF05 跨端控制同一会话。结合 Q06 明确模型账号和日志脱敏，C05、C06 验证 Ask、Plan、Agent 的授权范围与一人一设备。
3. D07–D09 关联观察、决策摘要、动作、结果与证据。人工审核 Finding，PF06 后接入 06 的候选文件生成与验证能力，拒绝 Diff 时保留原文件。

## P8 探索与报告

2026-12-15 完成 [P8 专项验收](../../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md#p8--hybridagent-与覆盖报告)。Explore 支持 Robot、Hybrid、Agent 和已观察路径重放。可信窗口可显式切换白盒，按构建查询本地覆盖，检查热区与源码依据，从缺少证据的分支切换场景再执行。CLI 负责候选测试的预览、批准与运行，Studio 读取同一份本地测试结果。

C05、Q06 继续跟踪通用 Agent 侧栏和模型账号管理。F01 验证多 Persona 隔离，F04 验证有证据的失败分析与项目记忆审阅。
