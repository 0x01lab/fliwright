---
name: fliwright-tdd
description: 用 Fliwright 在目标 Flutter 项目中以 TDD 开发功能或修复缺陷。适用于先写失败测试、实现业务代码、重构和回归验证，以及继续已有的红绿循环。Test-driven Flutter app development and bug fixes with Fliwright.
---

# Flutter 项目测试驱动开发

在用户指定的 Flutter 项目根目录工作。先读项目约定、对应的 Dart 业务代码和附近用例，核对当前构建、入口和可用的测试环境。用户只要补测试时，按[自动化编写指南](../write-fliwright-tests/SKILL.md)交付测试，保留发现的业务缺陷。仅运行或恢复已有会话时，使用 [CLI 运行指南](../fliwright-cli-workflows/references/tdd.md)。

## 每次验证一个可观察的行为

1. **确定起点和预期。** 把需求缩小到一个能区分新旧行为的例子。用项目现有的 Dart 单元或 Widget 测试覆盖独立逻辑。涉及真实页面、导航或请求时，按[自动化编写指南](../write-fliwright-tests/SKILL.md)在 `.fliwright/tests/` 新增或扩展用例。复用项目 fixture 和具名组合 `TestScenario`，已登录业务场景使用 App 提供的 `auth.seedLoggedIn`。保留要验证的用户动作。
2. **红。** 先在修改前的构建上运行最小用例。已有复现用例时直接复用。核对选中的用例、实际断言、错误和时间线。编译、连接、场景、定位错误或零条执行都不能证明缺陷。意外通过时检查起点和断言，确认行为已经满足需求就无需改动业务代码。
3. **绿。** 确认失败来自目标行为后，在目标 App 中做最小实现。同步更新后的构建，在相同条件下重跑原用例。维持原验收标准，避免通过放宽断言、跳过用例或预置成功结果获得通过。
4. **重构和回归。** 通过后再整理代码，每次重构后重跑该用例。按影响范围补跑相关测试和项目静态检查。界面变化要在最终构建上[截图并实际查看](../fliwright-cli-workflows/references/visual-review.md)，有设计稿时对比同一状态。视觉修复后重新测试和截图。

例如，保存失败后重试应保留输入。用场景准备已填写的表单和首次失败响应，点击保存后断言错误提示与输入内容。先确认旧版本确实清空了输入，再修复状态处理。重试前切换成功响应，验证再次提交的值和最终页面。

## 选择执行方式

按 [CLI 运行指南](../fliwright-cli-workflows/references/tdd.md)选择单次运行或持久会话。Fliwright Server 会复用项目会话。恢复任务前用 `session list --json` 和 `tdd status --session "$SESSION_ID" --json` 核对目标、焦点、构建和上一轮证据，避免重置其他客户端的运行环境。缺少设备或 Bridge 时继续完成可运行的本地测试和静态检查，明确标记尚未验证的阶段。交付时说明原失败、业务改动、同一用例复测、回归范围和证据位置。
