# 07 · 本地地图与交互发现

主责编号 `D01–D06` `F02` `Q04–Q05` `ID01–ID08` `ID10` `ID21–ID26` `ID29–ID31` `PF02` `PF03` `LM01` `LM03–LM06` `LM08` `LM10–LM14`

负责平台交互发现、地图与 CLI 入口。Swift `AppMap/` 与 Host `map/`、`discovery/` 只负责原生展示和 IPC 适配，不能成为 CLI 依赖。按[专项设计](../../superpowers/specs/2026-12-13-studio-interaction-discovery-engine.md)与[专项清单](../../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md)分段交付。

## 首次交付

1. P0 按 [Living App Map 与 Git](../../superpowers/specs/2026-12-14-living-app-map-and-git.md) 将 LM01、LM03–LM04 和 04 的 LM02 串起来。用两版资产页验证稳定分片、增量生命周期、部分接受与过期拒绝。以 D01、ID01–ID02 的共用样例交给 03 绘制交互层。同步 Q04 的格式和迁移策略。
2. ID03–ID08 核查只读入口与目标身份，协调 Bridge 与 Core 两端协议测试。PF02 注册 `app discover`，LM05、ID10 用真实样例验证 App 和工作树保持原样，本机只产生一份待审变化。交给 03 用同一观察验收 ID09。
3. P4 通过 PF03、LM06 验证增量建图和重建后即可交给 08。同步与 04 完成 LM07、LM08 及 Q05 的审核、Git 语义差异和无 Git 降级实测。D04–D06 消费平台投影和 PF04 的回放结果。

## 后续交付与验收

收到 ID20 后，P6 与 04 验收 LM10 跨端审核。P7 可独立执行 ID21–ID26、LM11，确认 Git 影响和黑白盒隔离，再交给 08 验证模型建议。ID28 后按 ID29–ID31、LM12 验证分版本覆盖和重建幂等，向 06、08 提供 PF06 与 ID32 输入。F02 展示历史与同口径版本变化。向 03 提供 V01 的合并误判、低置信度和重放失败测试。LM13–LM14 为后续三方合并与 MR 报告。
