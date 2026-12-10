# Fliwright 测试编写参考 — 索引

原生 UIKit / Android 控件、系统权限弹窗、原生输入与 Flutter 混合测试见 [native.md](./native.md)。

本目录是 **`write-fliwright-tests`** 技能的支撑知识库。
按需加载你需要的主题；写测试前不需要全部读完。

> 如果你是初次接触本框架，先看 **[getting-started.md](./getting-started.md)**。
> 想要一份把所有签名汇成一页的速查表，跳到 **[api-quick-reference.md](./api-quick-reference.md)**。
> 被测流程只要**触发人机校验 / 阿里云滑块 / 行为验证 / WebView 覆盖层**，先读 **[captcha.md](./captcha.md)** —— 这类组件不在 Flutter 控件树里，`getByKey`/`getByText`/`snapshot` 都看不到它。

## 主题地图

| 文档 | 覆盖内容 | 何时读… |
| --- | --- | --- |
| [test-templates.md](./test-templates.md) | 脚本内显式首页/Mock 清理 hooks、单条用例、`for` / `each`、不同场景、提交与请求验证 | 新建文件时选择包含显式 hooks 的用例结构 |
| [scenario-design.md](./scenario-design.md) | 从测试目标推导用例、前置状态、命名场景及契约匹配的 Mock，验证关键请求和 UI 分支 | 创建测试或调整覆盖行为，不依赖 GitLab |
| [vitest-authoring.md](./vitest-authoring.md) | 官方 API 与安装版本、参数化、hooks/cleanup、串行隔离、用例收集与编辑器发现 | 新建测试或调整注册、参数化、生命周期 |
| [mock-rule-sets.md](./mock-rule-sets.md) | 项目共享与 Item 专属 Mock、显式覆盖、用例隔离和规则追溯 | 你在为 Item 验收组合数据或迁移重复 Mock helper |
| [getting-started.md](./getting-started.md) | 桥接设置、第一个测试、环境变量、运行测试 | 你在写第一个 Fliwright 测试 |
| [timeline-native.md](./timeline-native.md) | 新版 `script`/`test`、`flow`、timeline-aware `mock`、`agent`、`expect(locator, title?)`、timeline/CLI inspection | 你在写新版自动化脚本、清理录制产物、或需要 AI/agent 可读失败 |
| [logging.md](./logging.md) | `logger` fixture、结构化 JSONL 日志、pretty/compact/jsonl 格式、stderr/stdout/file 输出、日志环境变量 | 你需要脚本进度输出、agent 可读日志、CI 日志或调试细节 |
| [test-harness.md](./test-harness.md) | `@fliwright/vitest` fixture：`test`、`script`、`flow`/`mock`/`agent` fixture、`expect`、`createFliwrightTest`、hooks、环境变量、失败上下文 | 你在决定如何接入 driver 生命周期 |
| [scenarios.md](./scenarios.md) | `TestScenario`、组合 layers、`test.scenario`、`auth.seedLoggedIn`、retry 与首帧隔离 | 你要准备复用环境或已登录业务测试 |
| [parity-testing.md](./parity-testing.md) | Web/Playwright 与 Flutter 的跨端对比、fixture、双端绑定、检查点、规则、报告和运行 | 你要编写或调试跨端对比测试 |
| [support-settings.md](./support-settings.md) | Support 参数的字段声明、VS Code 表单、本机存储与运行时读取 | 你要给项目 support 添加可视化配置，或扩展面板的控件类型 |
| [selectors.md](./selectors.md) | 选择器格式、`getByX`、作用域（`descendant`/`ancestor`/`and`/`or`/`nth`/`first`/`last`/`filter`/`containing`）、`subtype`/`tooltip`/`state` | 你需要稳定地定位某个控件 |
| [actions.md](./actions.md) | `click`/`longPress`/`drag`/`dragTo`/`slideTo`/`pinch`/`type`/`fill`/`clear`/`dismissKeyboard`/`pressKey`/`setCheckbox`/`selectOption`/`scrollIntoView` + 底层 `clickAt`/`dragFrom` | 你要做手势 / 输入，或移动端软键盘遮挡按钮 |
| [assertions.md](./assertions.md) | Locator 匹配器、请求检查、`assert.response` 与 Vitest 响应字段匹配 | 你在验证 UI 结果、请求或 HTTP 响应 |
| [navigation.md](./navigation.md) | `navigate` / `currentRoute` / `goBack` / `waitFor` / `waitForNew` / `settle`、go_router 设置 | 你的测试跨越多个路由 / page |
| [forms.md](./forms.md) | `page.formHelper.analyze()` / `fill()` / `fillFields()`、语义类型、作用域、表单规则 JSON | 你在填表单或冒烟测表单 |
| [ai.md](./ai.md) | AI runtime（`aiRuntime` fixture / `ai` 命名空间：`ask`/`generate`/`classify`/`visible`/`inspect`）、自愈 self-healing、provider 配置、`FakerGenerator`/`SemanticInferrer`/`AssertionSuggester` | 你要用 AI 造数/视觉断言，或想知道选择器自愈怎么工作 |
| [mocks.md](./mocks.md) | timeline-aware `mock.*`、`driver.mock.*`、JSON mock 文件、HTTP controller 与 Flutter routes 的区别 | 你要 stub HTTP / 对请求做断言 |
| [screenshots-snapshots.md](./screenshots-snapshots.md) | `screenshot` / `screenshotFullPage` / `snapshot` / `findRef` / `ref`、桥接能力表 | 你在探查控件树、抓图、或处理 refs |
| [captcha.md](./captcha.md) | 阿里云人机校验 / 滑块 / WebView 覆盖层的识别、决策树、`flow.manual({ resumeWhen })`、`slideTo`/坐标拖动、mock 边界 | 被测流程**触发人机校验、滑块、行为验证**或任何**不在 Flutter 控件树里**的覆盖层——**必读** |
| [driver-lifecycle.md](./driver-lifecycle.md) | 手动 `FliwrightDriver`、`connect`/`dispose`、`sendRequest`、诊断信息、原始扩展 | 你需要自定义插件、原始扩展、或旧桥接兼容 |
| [state.md](./state.md) | `driver.state`（StateAdapter / Riverpod）：业务 provider 的 read / write / override / watch / listProviders | 你要检查或修改普通业务状态 |
| [app-instance.md](./app-instance.md) | `driver.app`（AppInstance）：身份、snapshot、显式 app-owned 能力 | 你要断言 app 身份/环境，或集成测试专用能力 |
| [cli.md](./cli.md) | 生成的 CLI 命令指南入口、CI 与离线工件 | 你在运行测试或搭自动化 |
| [agent-workflow.md](./agent-workflow.md) | schema 发现、app 探索、录制/生成、场景与失败证据 | 你在通过 CLI 探索行为或验证 |
| [troubleshooting.md](./troubleshooting.md) | 常见修复、桥接就绪检查、抖动选择器、崩溃 | 一个测试失败了，你需要解法 |
| [examples.md](./examples.md) | 可复制、带注释的完整测试脚本 | 你想要一个能照着改的模板 |

## 如何理解 Fliwright

Fliwright 通过运行中 Flutter app 的 VM Service（Dart 调试协议）来驱动它。
它不是浏览器工具。每个 `page.*` / `locator.*` 调用都会变成一个 JSON-RPC 请求，发给由 `FliwrightBridge`（`fliwright_bridge` 包）注册的 Dart 端扩展，而该扩展必须由 app 在 debug 构建里初始化。

```
Test (.test.ts, Vitest)
   │  @fliwright/vitest fixture creates one FliwrightDriver
   ▼
FliwrightDriver  ──►  VMServiceConnector (WebSocket)
   │                       │  JSON-RPC 2.0
   ▼                       ▼
Page / Locator / Mock   Flutter VM Service
                            │
                            ▼
                        FliwrightBridge extensions
                        (ext.fliwright.snap / .action / .extractForm / .mock.* / …)
```

以下这些推论会贯穿每一个测试：

- attach 模式需要已运行的 app；managed 模式由 CLI `--device-id` 启动。首帧隔离还需要 app 的 waiting bootstrap，见 [scenarios.md](./scenarios.md)。
- app 必须暴露当前桥接——旧桥接缺 `ext.fliwright.snap`、`ext.fliwright.action`、`ext.fliwright.extractForm`。见 [troubleshooting.md](./troubleshooting.md)。
- `flutter run` 打印的 VM URL 有时是 `http://…`，必须转成 `ws://…/ws`。fixture 自动转；用裸 driver 的脚本得手动转。
- 避免写死 `sleep()`。优先用 `waitFor()` / 自动等待的 `expect()` / `page.settle()`。见 [navigation.md](./navigation.md) 和 [assertions.md](./assertions.md)。

## 本文档的约定

- **以 TypeScript 为主。** 大多数示例用 `@fliwright/vitest` fixture。Dart 相关只对*被测 app*（桥接初始化）有意义，与测试代码本身无关。
- 每个签名都取自当前源码——若本文件的签名与代码不一致，以代码为准。重新读源码来重建理解，别依赖记忆。
- 标了 `// e2e` 的代码块改编自 `e2e/` 和 `.agents/skills/write-fliwright-tests/examples/` 中的真实测试。
