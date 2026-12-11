# Fliwright 跨端对比测试实施方案

- 日期：2026-12-10
- 状态：公开 Web 参考端已接入，合成交易表单方案保留为历史设计
- 设计依据：[跨端对比测试与扩展设计](../specs/2026-12-10-parity-testing-design.md)

## 当前实现与验收入口

Orderly App 的 `.fliwright/tests/` 对比用例通过 Playwright 打开 [已部署的 ETH-USDC 永续 Demo](https://demo.orderly.network/en/perp/PERP_ETH_USDC)，通过 Fliwright 操作真实 Flutter App。以下本地 BTC 表单和合成数据注入步骤保留为原始方案。

- 对比执行器要求两端目标提供就绪探针。执行器在首次操作前等待双端就绪，在步骤前和采集后复查，并将信号与时间戳写入报告。
- 访客限价单使用实际录入值比较价格、数量、金额和清空数量后的表单状态。
- 默认价格和费率保留页面读数。当行情修订或账户费率缺失时，相应字段为 `INCONCLUSIVE`。
- 独立的价格输入差异用例使用实际 Flutter UI 输入不同价格。报告应将价格差异与金额的输入不可比同时保留。
- `fliwright run` 在每个 attempt 写入 `parity-report.json`。VS Code 的 Trace View 加载当前 attempt 的报告时显示 Parity 视图。`artifacts export` 可打包报告及其截图。

## 交付目标

在项目现有 Vitest 测试中用 `createParityTest` 注册一个对比用例。运行 `fliwright run` 后，同一份合成业务输入驱动真实 Chromium 和 Flutter，生成按检查点组织的 `parity-report.json`。正常交易表单通过，注入手续费和预填错误时能定位对应字段，输入证据不一致时报告不可判定。

P1 以单个 Flutter attempt 和顺序执行为交付边界。用例通过 TypeScript 声明，Playwright 独立安装，所有既有单端测试继续使用原入口和报告。历史基准、双端 Flutter 设备和 Studio 按本文最后一节演进。

## 1. 工作包与开发顺序

每个任务先补能区分旧行为与预期行为的失败测试，再实现并运行该包的回归。任务 1 和 2 可在任务 0 确认目标能力后独立推进。任务 3 消费前两项，任务 4 在真实目标上验收全链路。

| 任务 | 建议落点 | 交付与合并条件 |
| --- | --- | --- |
| 0. 目标可行性 | `examples/form_demo/lib/parity_trade_main.dart`、`e2e/parity/`、`harness/stack/framework.json`、`harness/architecture/dependency-rules.json` | 建立 Flutter 交易表单和本地 Web 页面，实际验证 Key、`EditableText`、按钮、唯一解析、等待与截图。确定 Playwright 版本及 Chromium 安装方式，先登记依赖和包边界再更新清单与锁文件。 |
| 1. 执行与判定 | `packages/fliwright-core/src/parity/{contracts,compile,compare,run}.ts`、`src/index.ts`、`tests/parity/` | 用普通对象注册 fake targets 和 fixture，覆盖计划校验、独立断言、输入不可比、超时、取消、部分结果、清理和报告状态聚合。 |
| 2. 真实目标适配器 | `packages/fliwright-target-playwright/`、`packages/fliwright-vitest/src/parity/FlutterTarget.ts`。严格读取确有缺口时调整 Core `Locator.ts` | Web 支持受限导航、填入、点击和读取。Flutter 包装 Vitest 提供的 `Page` 和 `driver.app`。两个适配器通过相同合同用例，P0 的真实 smoke 迁移到正式测试。 |
| 3. Vitest 与产物 | `packages/fliwright-vitest/src/parity/createParityTest.ts`、`src/index.ts`、`AttemptContext.ts`，必要时 `runner.ts` 与 `TaskEndpointLease.ts`。产物接入 Core `RunSession.ts`、`TimelineArtifactStore.ts` 和 CLI `commands/run.ts`、`commands/artifacts.ts`、`ArtifactReferences.ts` | 现有 runner 发现用例并准备 Flutter。每个 attempt 的结果、状态和证据可以用现有 CLI 定位与导出，关闭时间线录制仍保留结构化结果。 |
| 4. 双端演示与交付 | `e2e/parity-trade.test.ts`、`e2e/parity/fixtures/spot-btc-fixed-v1.json`、`e2e/parity/` 下的 Web 表单与 support 模块、可选包 README | 在真实 Chromium 与 Flutter 上保存正常、故障及不可比运行证据。运行既有单端回归、验证打包及生成受影响的 `docs/features/`。 |

### 任务 0 · 先验证 Flutter 能力

在已有 `examples/form_demo` 增加独立 demo 入口，按现有 `FliwrightBridge.init` 接入。Flutter 表单在收到合成数据前显示未就绪；`TestScenario` 的 `app` layer 调用测试能力 `parityTrade.seed`，注入 fixture 并重置字段，`ready` 检查等待可用。当前 demo 的输入与状态都由该测试入口控制，可使用已启动 App 的 `attach` 模式。真实项目如在首帧读取已有登录态或加载行情，仍通过具名 `managed-start` 场景和现有测试 bootstrap 处理。

先跑真实探针，记录实际的 `WidgetInfo` 与错误响应。

| 验证 | 数据读取与处理 |
| --- | --- |
| 文本 | 标识指向 `Text` / `RichText`，通过唯一匹配读 `WidgetInfo.text`。 |
| 输入值 | 对有 Key 的 `TextField` 定位其范围内的 `EditableText`，读取 controller 值在 Bridge inspect 返回中的 `text`。保留清空后的 `''`。 |
| 按钮状态 | 标识指向已验证支持的 Flutter 按钮，检查 `properties.enabled` 是布尔。用可用/不可用两种状态验证读回。 |
| 重复、缺失和协议错误 | 验证单次解析如何返回匹配数量及错误。Core `Locator.resolveAll` 当前只取 matches/widgets，会把部分错误响应折叠为空。若 P0 复现该问题，给 Core 增加严格读取入口，保留成功标记、数量和错误，给 Parity 使用并补 selector 回归。 |
| 可见状态 | P1 保证用于动作的目标符合各端的可操作条件。Flutter `hitTestable` 可作为动作就绪证据。字段级可见性只在两端定义和行为已对齐后启用。 |

Playwright 使用 `getByTestId` 和 `getByRole`。在真实 Chromium 的局部页面上验证严格模式、延迟更新和浏览器上下文隔离。`TargetAdapter` 只声明实际可提供的观察属性。若标准 Flutter 控件仍读不出属性，先判断是定位层级还是 Bridge 确实缺失属性，再选择缩小定位范围或补通用 Bridge 能力。

## 2. 首版代码契约

平台适配器持有平台原生对象。Core 只转交配置中的业务 ID 和参数。计划编译会解析业务 ID、每端绑定和已声明能力；`open()` 只在测试体中触发。公开的扩展接口固定为 `TargetAdapter`、项目绑定和 fixture，P1 内置比较规则。

```ts
type TargetRole = 'reference' | 'candidate';
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

interface ParityCallContext {
  attemptId: string;
  role: TargetRole;
  stepId?: string;
  deadlineMs: number; // Epoch milliseconds
  signal: AbortSignal;
}

interface TargetAdapter {
  readonly contractVersion: 1;
  readonly kind: string;
  open(context: ParityCallContext): Promise<TargetSession>;
}

interface TargetSession {
  readonly build: string;
  readonly capabilities: ReadonlySet<string>;
  perform(actionId: string, args: JsonValue, context: ParityCallContext): Promise<void>;
  observe(observationId: string, context: ParityCallContext): Promise<ParityObservation>;
  screenshot(context: ParityCallContext): Promise<Uint8Array>;
  close(context: ParityCallContext): Promise<void>;
}

interface ParityFixture {
  readonly id: string;
  readonly version: string;
  readonly flutterScenario: string;
  readInput(role: TargetRole, checkpointId: string, context: ParityCallContext): Promise<InputEvidence>;
}
```

示例仅保留跨模块必需成员。`ParityObservation` 包含 `raw`、`source`、`observedAt`、定位描述和可选修订 ID。`InputEvidence` 包含环境、行情修订、投影后的实际输入及来源，字段依赖声明列出比较所需键。Web 的 fixture 安装由 Playwright adapter 的项目绑定在 `open()` 时完成，并入浏览器会话清理。Flutter 绑定由 `createParityTest` 在测试体内从 fixture `page` 和 `driver` 创建，关闭包装器由 Vitest 继续持有底层 App。`open()` 若中途失败，由适配器清理已取得的资源。

同一个目标包可以面向不同项目复用。项目注册的映射在适配器闭包中保存，`fillQuantity` 可映射到 Web 的测试 ID 与 Flutter Key，`openLimitBuy` 可展开为不同的步骤序列。动作定义同时注册参数校验、动作类型、目标就绪条件；用例通过固定 ID 引用。静态检查覆盖重复 ID、缺失双端映射、规则配置、无检查点、无必需字段和超时值。手写 TypeScript support 属于项目测试代码。来自场景数据、网页和报告的字符串仅当作参数及证据。

### 任务 1 · 执行算法

1. **编译。** `defineParityCase` 保留字段类型并校验声明。注册函数组合映射和 fixture 后执行引用检查，随后注册正常 Vitest case。收集测试目录时就能确认用例名称和场景。浏览器安装校验、环境变量读取和网络连接推迟到测试执行阶段。
2. **准备。** Flutter setup 由 `base.scenario(fixture.flutterScenario)` 执行。Web 适配器在 attempt 内创建 BrowserContext，先安装 fixture route 或启动本地测试页面，再允许导航。P1 demo 只用本地测试源。适配器校验导航、重定向与弹窗的目标来源，fixture 路由处理只覆盖已声明请求。
3. **观察。** 每端按计划执行动作并等到其就绪条件。检查点先读实际生效的输入修订，再观察 UI，最后重读修订。修订变化时在截止时间内重读整组观察。就绪等待只重复读取，用户动作每个 attempt 执行一次。Web 在离开检查点前保存该点所需的截图。
4. **判断。** 按声明顺序以 `(checkpointId, fieldId)` 配对。实际输入值和声明的依赖按字段比较。前提满足后执行跨端规则和每端独立断言。参考端动作失败归属 reference，已收集的数据保留，受影响的检查点注明未执行或缺少结果。`ERROR > CANCELLED > MISMATCH > INCONCLUSIVE > PASS` 聚合，单独保留全部状态及问题归属。
5. **清理。** 有界清理使用独立 finalization signal，Web 释放 context、browser 和本地 fixture。Flutter 通过现有 runner 管理。对借用 session 的动作超时，先等待原操作结束。若收尾窗口耗尽，managed app 由 runner 停止或重启后再复用。attach 模式若无法确认原操作已停止，在释放租约前以规范化端点摘要写入机器本地的待恢复标记。后续通过同一租约入口的 attempt 在准备 App 前检查标记，提示重启并使用新的 VM Service 端点。用两个 runner 进程验证标记的可见性。当前 VM Service 请求没有 `AbortSignal`，客户端结束等待后，原动作仍可能继续。重试只发生在已结束或已确认取消的只读调用上。

十进制规则使用 `(significand: bigint, scale: number)` 统一精度，比较时补齐 scale，绝对容差包含边界。首版建议限制整数与小数部分合计最多 64 个数字，按字段声明的语法解析无分组或合法 `en-US` 分组，金额输出始终为十进制字符串。单位、枚举和真实 `null` 独立处理。`enumMap` 遇到未知值返回 `INCONCLUSIVE`，定位或解码失败返回 `ERROR`。独立断言在可确认其自身输入前提时按端执行，与另一端的比较结果分别留档。

### 任务 3 · 注册、失败投影和导出

- `createParityTest(base, bindings)` 内部调用 `base.scenario(fixture.flutterScenario)(caseTitle, handler)`。执行阶段才访问 `task`、`page`、`driver` 和 `timeline`。由 `RunSession.perform` 或 `TimelineRecorder` 记录已执行的对比断言节点，确保满足现有 `requireAssertions`。同一测试的重试使用独立 attempt，重新执行具名场景准备和 BrowserContext 创建。
- 报告文件固定落在 `<runId>/tests/<testId>/attempts/<attemptId>/parity-report.json`。Core 产出结构化结果，由 Vitest 按 attempt 写入。使用临时文件加 `rename` 原子写入，脱敏后再持久化。Web 与 Flutter 截图通过 `TimelineArtifactStore` 写入，名字包含 role 和 checkpoint，字段通过 artifact ID 引用。录制关闭时仍写报告，自动截图按项目录制策略处理。
- `RunSessionResult` 增加可选 `parity: { status, reportPath, firstDifference? }` 作为索引。`reportPath` 相对于 attempt。先提交报告，再写索引，再把非 `PASS` 投影为 Vitest 失败。使用 runner 的 finalization budget 并保留明确的落盘失败；`AttemptContext.finalizeStep` 当前吞掉错误转为 evidence issue，必需报告写入应通过能回传失败的路径。
- 注册时添加只含用例 ID 与版本的 Vitest task metadata。若 Flutter 场景准备失败或在进入测试体前取消，runner 从该 metadata 识别对比用例，生成含 `phase: 'prepare'` 的最小报告。测试体已生成报告时，runner 只补充原有生命周期结果。测试覆盖准备失败、执行失败及两者的 artifact 路径。
- CLI 的 run report 从对应 attempt 摘要投影 `parityStatus` 和 report 路径。`artifacts export` 把 `parity-report.json` 纳入 schema 明确列出的文档，在 `ArtifactReferences` 中验证并收集报告的附件路径。标准录制时同时挂时间线引用，录制关闭时由 attempt 索引定位。导出测试覆盖相对路径、漏文件、越界和录制关闭。正常失败仍走 `fliwright run` 的现有非零退出规则，CI 细分原因读 `parityStatus`。

首版报告顶层包含 `schemaVersion`、`runId`、`testId`、`attemptId`、`caseId`、`status`、`targets`、`fixture`、`checkpoints`、`firstDifference`、`artifacts` 和 `cleanup`。字段结果保存 `status`、`code`、原始值、归一化值、各端独立断言和输入证据引用。`firstDifference` 保存 `checkpointId` 和 `fieldId`，仅指向明确差异。适配器声明的应用构建版本来自测试工程或部署元数据，浏览器版本与 Bridge 版本分别记录。准备阶段未取得的信息留空，并保留失败位置。

## 3. 真实双端 fixture 与验收

`spot-btc-fixed-v1.json` 是输入源。TypeScript fixture 模块读取同一份 JSON，Web 通过局部 fixture route 接收，Flutter 通过测试能力接收。Web 和 App 各自计算表单输出。Web 参考逻辑和 Flutter 候选逻辑分别实现，验收脚本对照独立预期值。测试探针读取应用当前使用的业务输入及修订，配置指纹只用于追溯。演示故障开关位于 Flutter demo 的测试能力中，正常计算路径与故障路径共用同一份常量输入；故障模式记录到运行元数据。

| 参数 | 固定输入或期望 |
| --- | --- |
| 交易对与方向 | `BTC-USDT`，限价买入，`en-US` |
| 行情 | 买一 `94990`，卖一 `95010`，最新价 `95020`，价格步长 `0.01` |
| 账户 | 可用 `10000 USDT`，费率 `0.001`，数量步长 `0.0001` |
| `default-price` | 预填价 `95000 USDT/BTC`，双端分别断言 |
| `calculation` | 输入数量 `0.01 BTC`，金额 `950 USDT`，手续费 `0.95 USDT`，按钮可用 |
| `validation` | 清空数量后观察按钮禁用及项目声明的错误语义。按钮全程仅观察。 |

在 `e2e/parity-trade.test.ts` 注册 `parity:equal`、`parity:fee-mismatch`、`parity:prefill-mismatch` 和 `parity:input-mismatch`。预填故障走最新价，手续费故障让计算结果变成 `1.90 USDT`，不可比用例实际改动候选端费率。正常与故障测试都保留检查点、输入证据和执行状态。故障用例在产品 CLI 应退出非零；E2E 验收脚本分别启动 CLI 并断言预期退出、`parityStatus`、首个差异和附件，脚本自身在所有预期成立时通过。

| 验收项 | 要证明的结果 |
| --- | --- |
| 等价输入 | `PASS`，`95,000.00` 与 `95000` 等价，双端独立断言通过。 |
| 手续费或预填故障 | `MISMATCH`，分别首报 `calculation/fee` 与 `default-price/price`，能对照查看两端证据。 |
| 费率变化 | `calculation/fee` 为 `INCONCLUSIVE`，附两端实际使用的费率和修订，其他可比字段保持自身结果。 |
| 同错、异常与取消 | fake 集成覆盖双方同错、非法数字、未知枚举、空/多匹配、参考端崩溃、等待超时、取消后部分结果及清理失败。真实目标合同至少覆盖缺失/多匹配、延迟就绪、完成与清理。 |
| 可重复性及单端回归 | 正常和注入手续费错误各连续运行 10 次，比较语义结果与清理状态。已有关联包测试和 Flutter smoke 通过。 |

实现后的本地复现命令如下。第一个命令在独立终端运行，`<device-id>` 和 VM Service 地址由本地测试设备提供。Web 页面由 fixture 启动。

```sh
cd examples/form_demo
flutter run -d <device-id> -t lib/parity_trade_main.dart
```

```sh
# 仓库根目录。依赖登记、可选包及 demo 合并后执行。
pnpm install
pnpm build
pnpm --filter @fliwright/target-playwright exec playwright install chromium
node packages/fliwright-cli/dist/index.js run --cwd e2e \
  --test parity-trade.test.ts --test-name '^parity:equal$' \
  --vm-url "$FLIWRIGHT_VM_SERVICE_URL" --json
node packages/fliwright-cli/dist/index.js run --cwd e2e \
  --test parity-trade.test.ts --test-name '^parity:fee-mismatch$' \
  --vm-url "$FLIWRIGHT_VM_SERVICE_URL" --json
node packages/fliwright-cli/dist/index.js artifacts export <run-id> --cwd e2e \
  --output <export-directory> --json
```

提交前跑 `pnpm --filter @fliwright/core test`、`pnpm --filter @fliwright/vitest test`、`pnpm --filter @fliwright/target-playwright test`、`pnpm --filter @fliwright/cli test`，再跑 `pnpm build`、`pnpm lint`、`pnpm test`、`node scripts/verify-harness.mjs` 和 `pnpm package:check`。Flutter 侧跑 demo 的 `flutter analyze`、`flutter test` 和已有 smoke。现有 release 脚本会发现公开的 `@fliwright/` 包，需确认可选包版本与 release tag 一致，并在消费包检查中验证公开入口。真实双端报告留存浏览器、App、Bridge 版本和退出码。CI 的单测与合同测试可先复用现有质量任务，真实双端验收可以接入具备 Flutter 设备的 runner。

## 4. 后续扩展接入顺序

| 顺序 | 接入内容 | 实现时的验收 |
| --- | --- | --- |
| 1. 项目规则 | 选第二个真实场景，例如资产列表。验证按币种业务键对齐及重复项判定，再公开 `id@version` 的纯比较器注册接口。配置验证、规则版本及归一化证据写入报告。 | 同一份观察可离线重放比较。规则变更可识别，重复业务键有明确判定。 |
| 2. 历史基准 | 在 Core 增加批准基准的 manifest 和输入匹配逻辑；reference 侧由快照提供所需检查点，candidate 继续走现有 Vitest runner。 | 未批准或输入修订不一致不能通过。只更新 candidate 定位器时可在重验字段语义后复用基准。 |
| 3. VS Code 与 Cloud | 先解析同一份报告，在现有 Timeline Viewer 增加两端字段表和附件；再支持配对、Flow 步骤导入和 lockstep。Cloud 引用现有运行结果，并在已接入 WebMCP 的分支上扩展 `cloud_get_failure_evidence`。 | 同一 attempt 上各入口的状态、首个差异和证据一致。lockstep 两端达到 barrier 后才比较。 |
| 4. 多目标与 Agent | 双 Flutter 目标先补齐独立设备的生命周期和多租约。Agent 后续生成待审查的配对与参数，消费结构化报告诊断。 | 同一端点不可同时绑定两个角色，资源互斥可验证。生成的用例在 CI 可重复执行。 |
