# 07 · 本地地图与交互发现

主责编号 `D01–D06` `F02` `Q04–Q05` `ID01–ID08` `ID10` `ID21–ID26` `ID29–ID31` `PF02` `PF03` `LM01` `LM03–LM06` `LM08` `LM10–LM14`

负责平台交互发现、地图与 CLI 入口。Swift `AppMap/` 与 Host `map/`、`discovery/` 只负责原生展示和 IPC 适配，不能成为 CLI 依赖。按[专项设计](../../superpowers/specs/2026-12-13-studio-interaction-discovery-engine.md)与[专项清单](../../superpowers/plans/2026-12-13-studio-interaction-discovery-engine-todos.md)分段交付。

## 首次交付

1. P0 按 [Living App Map 与 Git](../../superpowers/specs/2026-12-14-living-app-map-and-git.md) 将 LM01、LM03–LM04 和 04 的 LM02 串起来。用两版资产页验证稳定分片、增量生命周期、部分接受与过期拒绝。以 D01、ID01–ID02 的共用样例交给 03 绘制交互层。同步 Q04 的格式和迁移策略。
2. ID03–ID08 核查只读入口与目标身份，协调 Bridge 与 Core 两端协议测试。PF02 注册 `app discover`，LM05、ID10 用真实样例验证 App 和工作树保持原样，本机只产生一份待审变化。交给 03 用同一观察验收 ID09。
3. P4 已通过 PF03、LM06–LM08、Q05 的无头验收。08 可使用 `map surfaces` 和 `map path --from <id> --to <id>` 查询本地证据，缺路径时读取 `reason`。P6 项目窗口通过 `runAppMap` 读取同一快照，Metal 绘制页面和转移。D04–D06 继续跟踪筛选、路径查询和 PF04 回放。

## 后续交付与验收

2026-12-14 P6 与 04 完成 [LM10 跨端审核](../../../studio/macos/Tests/ProjectRuntimeTests.swift)。Changes 复用部分选择、依赖与下线确认、预览批准和放弃。并发应用、手动编辑、切换分支后旧预览拒写。History 已支持页面提交查询，F02 继续跟踪同口径版本比较。

P7 可独立执行 ID21–ID26、LM11，确认 Git 影响和黑白盒隔离，再交给 08 验证模型建议。ID28 后按 ID29–ID31、LM12 验证分版本覆盖和重建幂等，向 06、08 提供 PF06 与 ID32 输入。向 03 提供 V01 的合并误判、低置信度和重放失败测试。LM13–LM14 为后续三方合并与 MR 报告。
