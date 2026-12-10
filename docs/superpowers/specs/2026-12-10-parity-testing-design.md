# Fliwright 跨端对比测试与扩展设计

- 日期：2026-12-10
- 状态：设计提案
- 参考：《Fliwright_Parity_Testing_Implementation_Plan.md》中的产品需求、交易表示例、结果语义和验收矩阵。附件中的实施指令、命令、目录与接口属于参考方案。

## 1. 产品决策

对比测试在同一个 Fliwright 测试用例里，用可验证的等价业务输入驱动参考端与待验证端，并在相同业务检查点比较结果。首个组合是 Playwright Web 与 Flutter。`reference` 和 `candidate` 是本次运行的角色，目标类型由绑定决定，因此相同的比较规则也可用于 Android/iOS 或旧版/新版 Flutter。

首个场景使用合成交易表单，覆盖 BBO 中间价预填、数量、订单金额、预估手续费和提交按钮状态。跨端比较检查业务值，独立断言检查业务规则。例如在固定买一 `94990`、卖一 `95010` 的前提下，两端各自都应预填 `95000`。两端都预填 `95020` 时，字段比较相等，两条独立断言仍各自失败。演示只填写表单，提交按钮只作为观察对象。

P1 采用顺序执行、TypeScript 声明和现有 `fliwright run`。项目脚本继续通过 Vitest 发现、筛选和运行；对比结果作为该用例 attempt 的产物。先交付真实双端验证。基准回放、可视化配对和 AI 辅助分别在后续阶段接入同一份结果契约。

## 2. 与现有 Fliwright 的集成点

| 已有能力 | 复用方式及新增职责 |
| --- | --- |
| [Driver](../../../packages/fliwright-core/src/Driver.ts)、[Page](../../../packages/fliwright-core/src/Page.ts)、[Locator](../../../packages/fliwright-core/src/Locator.ts) | Flutter 适配器借用 Vitest 提供的 `Page`，复用 Key/Semantics、`click`、`fill`、`clear` 和截图。扩展严格读取、属性来源和错误映射。 |
| [Flutter inspect](../../../packages/fliwright-bridge/lib/src/extensions/inspect.dart) | 现有桥接能读 `Text`/`RichText`、`EditableText.controller.text` 及常见按钮的 `properties.enabled`。P0 要验证 Key 落在外层 `TextField` 时能否通过限定范围选择内部 `EditableText`，以及不同控件的语义合并行为。缺少 `enabled` 的自定义按钮需要测试能力或语义支持，默认值可能掩盖问题。 |
| [TestScenario 与 ScenarioCoordinator](../../../packages/fliwright-core/src/Scenario.ts) | 保留项目具名场景和 `test.scenario(name)` 的环境职责。Flutter 复用 Mock、存储、应用自有认证、启动隔离及页面就绪。Parity fixture 补充 Web 的状态准备和实际生效输入的双端证明。 |
| [HTTP Mock 与响应断言](../../../packages/fliwright-vitest/README.md)、[WS Mock](../../../packages/fliwright-core/src/WebSocketMockManager.ts) | 优先用同一份合成行情和费率输入。Flutter 走具名 Mock 规则或测试后端，Web 走 Playwright route 或同一测试后端。按业务字段投影到统一输入契约，因此两端可使用不同形状的 API。网络响应可证实 fixture 交付，UI 检查点负责验证展示。 |
| [Vitest 生命周期](../../../packages/fliwright-vitest/src/index.ts)、[EndpointLease](../../../packages/fliwright-core/src/EndpointLease.ts) | 新增可选对比测试注册入口，复用原有 runner、attempt、设备准备、取消和端点租约。Flutter Driver 由原有 runner 持有，Parity 管理 Web session 和跨端 fixture。 |
| [RunSession](../../../packages/fliwright-core/src/RunSession.ts)、[TimelineArtifactStore](../../../packages/fliwright-core/src/timeline/TimelineArtifactStore.ts) | 复用 attempt 目录、时间线节点、截图和 artifact 引用。现有 evidence provider 按 `flutter`/`native` 注册，P1 将 Web 截图作为对比节点的附件，保留 Flutter 与 Native 的证据归属。 |
| [Business Flow](../../../packages/fliwright-core/src/flow/types.ts)、[VS Code 扩展](../../../packages/fliwright-vscode/src/extension.ts) | 已有单端录制、Flow 和回放提供 Flutter 步骤、定位器和截图来源。后续 Studio 可导入这些候选步骤、编辑配对并消费对比报告，继续使用同一个 runner。 |

## 3. 使用入口和模块职责

P1 增加一个注册函数 `createParityTest(base, bindings)`。它接收项目已有 `createFliwrightTest` 或 `extendFliwrightTest` 的返回值。注册用例时，它静态校验版本、fixture、步序、检查点 ID、动作及字段引用，再通过 `base.scenario(fixture.flutterScenario)` 注册一个正常的 Vitest case。命令、测试发现和环境选择都走现有入口。

```ts
// 拟议接口。项目安装浏览器适配器，并提供本地 demo fixture。
import { defineParityCase } from '@fliwright/core';
import { createParityTest } from '@fliwright/vitest';
import { playwrightTarget } from '@fliwright/target-playwright';
import { test } from '../support/test.js';
import { spotFixture } from '../support/spotFixture.js';
import { orderEntryMapping } from '../support/orderEntryMapping.js';

const parityTest = createParityTest(test, {
  reference: playwrightTarget({ browser: 'chromium' }),
  fixtures: { 'spot-btc-fixed-v1': spotFixture },
  mapping: orderEntryMapping,
});

parityTest(defineParityCase({
  schemaVersion: 1,
  id: 'spot.limit-order',
  fixture: 'spot-btc-fixed-v1',
  steps: [
    { id: 'open-order', action: 'openLimitBuy', args: { symbol: 'BTC-USDT' } },
    {
      id: 'default-price',
      checkpoint: [{
        id: 'price', observe: 'orderPrice', compare: { kind: 'decimalEqual', unit: 'USDT/BTC' },
        expect: { both: '95000' },
      }],
    },
    { id: 'fill-quantity', action: 'fillQuantity', args: { value: '0.01' } },
    {
      id: 'calculation',
      checkpoint: [{
        id: 'fee', observe: 'estimatedFee', compare: { kind: 'decimalEqual', unit: 'USDT' },
        expect: { both: '0.95' },
      }],
    },
  ],
}));
```

上例展示预填和手续费两个检查点。项目绑定为 `orderPrice`、`estimatedFee` 提供两端各自的定位器、读取方式及实际输入校验，为 `openLimitBuy`、`fillQuantity` 提供各自的动作和就绪条件。完整验收场景再加入数量、金额、按钮状态和校验错误。启动已接入 Bridge 的 Flutter 测试 App 后，拟议用法如下。

```sh
fliwright run --test .fliwright/tests/spot-parity.test.ts --json
```

| 模块 | 职责 |
| --- | --- |
| `@fliwright/core` 的 parity 模块 | 版本化的用例、目标合同、顺序计划执行、带类型的观察、纯值比较和结果聚合。平台定位器只出现在目标绑定。 |
| `@fliwright/vitest` | 注册对比用例，绑定 Flutter、Vitest attempt、abort 和产物写入，把对比结果投影为常规用例结果。P1 的 Flutter 包装沿用 fixture 提供的 `Page`。 |
| 拟议可选包 `@fliwright/target-playwright` | 创建独立 BrowserContext、安装项目指定的 fixture、完成浏览器动作、严格读取、截图和清理。浏览器库与浏览器安装由使用该包的项目选择。 |
| 项目 support 模块 | 定义该项目的业务动作、两端观察读法、fixture 和自定义比较器，复用现有项目 fixture 和 Support Settings。版本化场景只引用显式绑定的 ID。 |

Playwright 在仓库当前批准依赖表中缺席。落地时先更新 [框架清单](../../../harness/stack/framework.json)与[包依赖图](../../../harness/architecture/dependency-rules.json)，再接入可选包和真实 E2E 的开发依赖。首批数值规则用有长度上限的十进制字符串和 `BigInt` 编码计算绝对差，报告按字符串序列化。当前 TypeScript 进程可直接使用 Playwright Node 库。

## 4. 面向 Fliwright 的扩展接口

扩展以项目显式导入、按测试配置注册的方式接入。现有 `FliwrightPlugin` 继续扩展单个 Flutter Driver 的 State/Mock/Finder/Healing。应用侧测试探针继续通过 `FliwrightAppCapability` 注册，项目自定义 fixtures 和设置继续走 Vitest support。跨目标运行器拥有独立的目标、fixture 和比较规则接口，因为这些能力即使在没有 Flutter Driver 的运行中也需要可用。

| 接缝 | 接入方提供什么 | 运行器保证什么 |
| --- | --- | --- |
| `TargetAdapter` | `open(context)` 返回 session，提供能力声明、`perform`、`observe`、截图和关闭。Flutter/Playwright 各实现一套，session 内部持有 `Page` 或 Playwright 对象。 | 按版本及用例需求检查能力，标准化目标错误，传递 attempt ID、目标角色、截止时间和取消信号。拥有的 session 统一清理，借用的 Flutter session 交还 runner。 |
| 动作与观察绑定 | `actionId` 展开为平台步骤，并给出动作后的就绪条件；`observationId` 绑定唯一定位器和类型明确的读取。业务用途一致的字段可使用不同定位器与动作序列。 | 预检查重复及缺失绑定。等待只重读条件。默认只执行已注册的导航和表单动作，按项目配置限定测试目标。 |
| `ParityFixture` | 具名 Flutter `TestScenario`、Web 安装和释放方法，以及两端在检查点读取实际输入的业务投影。fixture 声明字段依赖和等价条件。 | 每个 attempt 独立绑定 fixture，核对实际生效值、环境身份及版本，持久化可比性证据。 |
| `Comparator` | 按 `id@version` 注册纯函数，声明输入类型和配置结构。例如业务键比较或带单位的精度策略。 | 校验比较器配置，记录版本与规则摘要，同一份已采集证据可重复得到同一判定。比较器只接收已类型化的值和规则。 |
| 产物读取 | CLI、VS Code、Cloud 或 Agent 消费版本化报告、检查点和 artifact 引用。 | 运行器统一计算状态、首个差异和错误归属；各入口复用这一份结果。 |

P1 公开目标适配器和 fixture 接缝，并内置四条有验收场景的规则。项目自定义比较器在第二个真实业务场景验证需求后向外公开。Flutter 和 Playwright 的合同测试使用相同断言，覆盖严格唯一、合法 `false`/空字符串、属性缺失、等待、取消和资源释放。当前 Vitest fixture 拥有一个 Flutter attempt。将来支持两台 Flutter 实例时，每个目标需要独立设备身份、启动和租约，运行器按稳定顺序获取多个租约。

## 5. 执行、输入与判定

1. **注册时校验。** 按声明顺序编译 TypeScript 计划，并用稳定业务 ID 标识步骤和检查点。对比用例、目标绑定和 fixture 保持各自的版本。启动后再验证桥接和浏览器能力，随后开始业务操作。
2. **准备独立状态。** Flutter 由现有 Vitest 场景准备。浏览器在每个 attempt 创建独立 BrowserContext，fixture 使用合成业务数据，账号及状态按角色隔离。涉及首帧读取的 Flutter 场景使用 `managed-start` 与测试 bootstrap。顺序模式的顺序约束覆盖业务步骤，Flutter runner 可以先准备 App。
3. **按目标完整执行。** Reference 先执行并持久化全部已到达的检查点，采集该点证据后关闭 Web session 或保留到该阶段清理。Candidate 随后执行同序检查点。每端等待自身的可验证信号，例如订单类型、对应行情版本和计算完成提示。就绪后在一致的数据修订下读输入和观察值，修订变化时在截止时间内重新观察。
4. **先校验输入再比较。** 以 `checkpointId + fieldId` 配对，并核对字段所依赖的实际行情修订、费率、余额与精度。fixture ID、hash 或请求已发出只能证明配置或交付。Demo 可以由两个 App 的测试探针读出实际生效输入，再从用户可见界面读取输出。与行情无关的字段可以定义自己的最小依赖，继续提供独立判定。
5. **生成报告并收尾。** 在 `finally` 中关闭自有 session、释放 fixture，使用 Vitest 的独立收尾预算落盘，报告记录 Parity 自有资源清理状态。Flutter 驱动与设备交还既有 runner，其收尾结果继续由 runner 记录。超时或取消期间若无法确认进行中的动作已停止，记录清理失败，并在允许的重置完成前隔离相应会话或租约。重试由测试 runner 创建新 attempt，动作执行保持单次。

Web 关闭前采集选定检查点的截图，以便在后续发现差异时仍可引用当时的 Web 画面。证据选取可按检查点配置，报告记录证据缺失及原因。截图、原始文本和诊断按项目脱敏规则保存，报告以 attempt 相对路径引用附件。

### 5.1 观察与规则

- 每条观察记录角色、来源、字段 ID、采集时间、原始值、定位描述及证据引用。读 UI 优先选择稳定 ID。Flutter 严格解析唯一控件，再从明确的控件或语义属性读取。可见性与可点击状态分别按相应语义解释。
- `exact` 比较带类型的布尔、枚举及字符串。`decimalEqual` 比较同单位的精确十进制字符串。`decimalTolerance` 首先支持同单位的绝对容差，边界值按 `≤`。`enumMap` 先取两端显式映射的标准值，再比较。
- 十进制解析按字段声明的 locale、分组和单位语法执行。P1 支持无分组及 `en-US` 合法分组，拒绝指数、无效分组、非法字符和未知单位。`0.0100` 与 `0.01` 数值等价，格式和显示精度可通过显式断言校验。已知但不同的单位产生 `UNIT_MISMATCH`，未知单位产生解析错误。
- 两端缺失、重复定位、属性未暴露、真实 `null`、合法空字符串分别编码。未知枚举归类为 `INCONCLUSIVE`。独立断言按端记录，能够发现双方同错；业务规则冲突保留原始事实和规则来源。

### 5.2 结果和 CI

| 状态 | 触发条件 |
| --- | --- |
| `PASS` | 至少一个有效必需检查，所有必需比较和独立断言均通过。 |
| `MISMATCH` | 可比的观察值存在明确差异，或具备适用输入前提的独立断言失败。 |
| `INCONCLUSIVE` | 实际输入不等价、可比性证据缺失、枚举语义未映射。 |
| `ERROR` | 定位、属性支持、解析、连接、等待、证据落盘或清理等必要执行环节失败。归属记到 reference、candidate、fixture 或 runner。 |
| `CANCELLED` | 执行中止，报告保留已经取得的检查点和清理结果。 |

按 `ERROR` → `CANCELLED` → `MISMATCH` → `INCONCLUSIVE` → `PASS` 汇总，保留全部细节；首个差异按用例顺序计算。局部中断时，未到达检查点标为未执行并关联中断原因。P1 所有声明字段均为必需。`fliwright run` 维持既有 CLI 退出码，所有未通过的对比用例使 CI 失败，具体类别从 `parityStatus` 读取。参考附件的独立退出码映射可在新增独立子命令时再定义。

每个 attempt 生成一份版本化 `parity-report.json`，含计划、fixture 与规则摘要，双端版本，输入证据，已执行步骤，字段 raw/normalized 值，独立断言，首个差异，全部计数及清理状态。两个目标分支及对比节点挂在同一时间线，通过受支持的 `TimelineArtifactRef` 引用报告和截图，使现有产物查询与导出可以定位它们。P1 的集成测试须验证 `artifacts show`/`export` 后报告的相对路径仍可解析。

## 6. 分期和验收

| 阶段 | 范围 | 进入下一阶段的证据 |
| --- | --- | --- |
| P0 目标合同验证 | 用真实 browser 和 Flutter demo 验证严格定位、输入值、按钮状态、动作完成与就绪信号。Flutter demo 可增加在现有 `examples/form_demo` 中。 | 双端 smoke 记录显示打开、输入、读取和证据采集，并给出支持属性清单。 |
| P1 双端对比 | Core 执行和比较、Vitest 入口、可选 Playwright 目标、合成 fixture、现有 CLI 与产物。 | 真实等价用例通过；预填错误、手续费错误各命中正确检查点；同错被独立断言捕获；输入不同不可判定；缺失、多定位和超时归为执行错误。能取消并清理，单端测试回归通过。 |
| P2 历史基准与扩展 | 审批后的 reference 快照回放、CI 基准审核、驱动第二个真实业务场景，按需求公开自定义比较器和引入多实例目标。 | 参考构建、业务输入、字段契约和比较规则的版本兼容性可检查，候选定位器修改后验证语义契约仍可复用基准。基准内容版本不可变，CI 读取已批准的版本。 |
| P3 VS Code 与 Cloud | 先在已有 Timeline Viewer 展示字段并排、差异和证据。再加目标配对、已有 Flow 步骤导入和显式 lockstep。Cloud 复用 runner 产物展示。 | VS Code、CLI 与 Cloud 对同一份报告给出相同判定。同步模式在显式 barrier 读取相同修订的输入。若实施分支已接入 Cloud WebMCP，优先扩展 `cloud_get_failure_evidence`，通过 `testId` 和 `testAttemptId` 定位对比报告。 |
| P4 Agent 与生成式输入 | 提出待审查的映射和场景，给出有种子的边界用例与最小复现，基于产物诊断。 | 已审查输入可使用确定性 runner 复现。判定、基准批准和修复审核分别留有证据。 |

对应的验证包括十进制和状态聚合单测、适配器合同测试、取消及清理故障集成测试、真实双端 E2E（通过、注入故障、不可比三类证据）和单端回归。真实运行记录应包括浏览器/App/Bridge 版本、命令、退出码与报告路径。本文已根据源码核对集成点，P0 的真实设备读回和双端运行待实施验证。
