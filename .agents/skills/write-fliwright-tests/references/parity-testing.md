# Web 与 Flutter 跨端对比测试

用 Playwright 驱动 Web 参考端（`reference`），用 Fliwright 驱动 Flutter 候选端（`candidate`）。两端按各自的界面完成同一业务流程，执行器按 `checkpointId` 和 `fieldId` 对齐观察结果。适用于订单金额、表单预填、校验状态等可用结构化字段衡量的结果。检查点截图用于复核运行状态。

## 从需求推导用例

1. 选定 Web 页面、Flutter 构建和业务预期。明确商品或市场、用户状态、语言、单位和影响结果的数据版本。复用或注册具名 `TestScenario`，让 Flutter 在每次 attempt（含重试）准备需要的认证、Mock 和数据。先查 [场景设计](./scenario-design.md) 和 [场景配置](./scenarios.md)。
2. 把用户操作写成 `action` 步骤。用例只声明业务动作 ID 和参数，两端在绑定中分别实现各自的导航、点击或填入。保持同一动作的参数含义和校验一致。把可复用的绑定放入 `.fliwright/support/`，在 `.fliwright/tests/*.test.ts` 中显式注册用例。
3. 在结果可观察时设置 `checkpoint`，例如预填完成、录入后算出总额、清空后显示校验状态。为每个字段声明唯一观察项、比较规则和 `dependsOn`。直接验证录入值可用 `dependsOn: []`。派生金额应依赖实际价格和数量，涉及费率或行情的字段还应依赖生效的费率或行情数据。
4. 为业务规则已确定的字段填写 `expected`。这样即使两端输出相同，双方算错仍会失败。用 `expectedInputs` 声明该预期所需的输入。某端缺少这些输入、输入不稳定或值不符时，该端的独立断言为 `INCONCLUSIVE`。根据验收目标选择正常流程、边界值和校验分支。对于预期可比的用例，验证单端输出变化能在对应字段报 `MISMATCH`。

### 输入和比较规则

`fixture.flutterScenario` 选择项目中已注册的场景。`fixture.readInput(session, checkpointId, context)` 读取各端在该检查点实际生效的输入，返回 `source`、`revision` 和 `values`。读取表单的当前值或可信的业务探针，避免直接回填动作参数或计划配置。执行器在采集字段前后检查同一端的修订和值是否稳定。跨端可比性看 `dependsOn` 中的键在两端是否存在且严格相等。若业务要求两端使用同一行情版本，把该版本也写入 `values` 并声明为字段依赖。需要统一格式时，用同一套规则归一化输入值和 `expectedInputs`。

- `exact` 严格比较值和类型，适用于布尔状态和格式统一的字符串。`''` 可表达清空后的输入值。
- `decimal` 将十进制值精确比较，支持以字符串声明绝对容差 `tolerance`。约定统一单位，定位只含数字的文本节点。可读取 `950.00` 和 `1,250.00` 这类十进制字符串。货币符号和单位后缀无法由内置规则解析。
- `enumMap` 用 `values: { reference: { ... }, candidate: { ... } }` 将各端实际标签映射到同一组业务状态。未映射的值会得到 `INCONCLUSIVE`。`expected` 填规范化后的状态。

### 双端就绪和定位

两端都要提供只读 `readiness`。用具体业务信号确认所需页面、表单和数据已可操作，例如已加载标记或当前市场 ID。执行器在首次操作前等两端就绪，随后按参考端、候选端顺序分别执行整条流程，每一步前检查当前端，采集检查点后再次复查。探针可多次调用，动作只在本次 attempt 中执行一次。Flutter 入口准备可放到具名场景或候选端 `prepare`，需要覆盖的导航应作为业务动作。沿用目标项目已有的测试生命周期和 Mock 清理约定。

Web 优先使用 `getByTestId` 或带名称的 `getByRole`。Flutter 的独立交互控件、可单独定位的容器和动态文本在创建处声明稳定 `key: const ValueKey<String>('feature-action')`。组合控件从传入 ID 派生子操作和字段 ID，重复项用稳定业务标识，保留现有测试引用的 ID。Flutter 填入时可定位带 Key 的 `TextField`，读值时在其范围内定位 `EditableText`。`text` 要指向实际文本节点，`enabled` 要指向 Bridge 能返回布尔 `properties.enabled` 的控件。先在两端核对定位唯一性和实际读数。

## 用例模板

以下示例适合已注册 `parity.order-form` 场景的项目。场景及参考页面都应准备同一计价单位和初始业务状态。将示例 URL、场景、Key、测试标题和预期替换为项目实际契约。示例中的 `order-ready`、`order-ready-state` 是表单数据加载完成的标志，`order-total-value` 只显示数字。若表单需要等待异步重算，用可观察的完成信号作为检查点采集前的就绪条件。

```ts
import { defineParityCase, type ParityFixture } from '@fliwright/core';
import { createPlaywrightTarget } from '@fliwright/target-playwright';
import { createParityTest, type ParityTestBindings } from '@fliwright/vitest';
import { test } from '../support/app-test.js';

const reference = createPlaywrightTarget({
  url: process.env.PARITY_REFERENCE_URL ?? 'https://example.test/order',
  build: process.env.PARITY_REFERENCE_BUILD ?? 'order-web',
  context: { locale: 'en-US' },
  async readiness(page) {
    const ready = await page.getByTestId('order-ready').isVisible();
    return { ready, source: 'Web order-ready' };
  },
  actions: {
    fillPrice: {
      validate: args => typeof args === 'string',
      async run(page, args, { timeout }) {
        await page.getByTestId('order-price-input').fill(String(args), { timeout });
      },
    },
    fillQuantity: {
      validate: args => typeof args === 'string',
      async run(page, args, { timeout }) {
        await page.getByTestId('order-quantity-input').fill(String(args), { timeout });
      },
    },
  },
  observations: {
    price: { kind: 'value', locator: page => page.getByTestId('order-price-input') },
    quantity: { kind: 'value', locator: page => page.getByTestId('order-quantity-input') },
    total: { kind: 'text', locator: page => page.getByTestId('order-total-value') },
  },
});

const candidate: ParityTestBindings['candidate'] = {
  build: process.env.PARITY_CANDIDATE_BUILD ?? 'order-flutter',
  async readiness({ page }) {
    const state = await page.getByKey('order-ready-state').readUnique();
    return { ready: state?.text === 'Ready', source: 'Flutter order-ready-state' };
  },
  actions: {
    fillPrice: {
      validate: args => typeof args === 'string',
      async run({ page }, args) {
        await page.getByKey('order-price-input').fill(String(args));
      },
    },
    fillQuantity: {
      validate: args => typeof args === 'string',
      async run({ page }, args) {
        await page.getByKey('order-quantity-input').fill(String(args));
        await page.dismissKeyboard();
      },
    },
  },
  observations: {
    price: {
      kind: 'value',
      locator: ({ page }) => page.getByKey('order-price-input').getByType('EditableText'),
    },
    quantity: {
      kind: 'value',
      locator: ({ page }) => page.getByKey('order-quantity-input').getByType('EditableText'),
    },
    total: { kind: 'text', locator: ({ page }) => page.getByKey('order-total-value') },
  },
};

const fixture: ParityFixture = {
  id: 'order-form',
  version: '1',
  flutterScenario: 'parity.order-form',
  async readInput(session, _checkpointId, context) {
    const price = await session.observe('price', context);
    const quantity = await session.observe('quantity', context);
    return {
      source: `${price.source} / ${quantity.source}`,
      revision: JSON.stringify([price.raw, quantity.raw]),
      values: { price: price.raw, quantity: quantity.raw },
    };
  },
};

const parity = createParityTest(test, { reference, candidate, fixture });

parity('Web 与 Flutter 的订单价格和金额一致', defineParityCase({
  id: 'order-total',
  version: '1',
  steps: [
    { kind: 'action', id: 'fill-price', action: 'fillPrice', args: '95000' },
    { kind: 'action', id: 'fill-quantity', action: 'fillQuantity', args: '0.01' },
    {
      kind: 'checkpoint',
      id: 'calculation',
      screenshot: true,
      fields: [
        {
          id: 'entered-price',
          observation: 'price',
          dependsOn: [],
          rule: { kind: 'decimal' },
          expected: '95000',
        },
        {
          id: 'total',
          observation: 'total',
          dependsOn: ['price', 'quantity'],
          rule: { kind: 'decimal', tolerance: '0.01' },
          expected: '950',
          expectedInputs: { price: '95000', quantity: '0.01' },
        },
      ],
    },
  ],
}));
```

在该示例中，如果 Flutter 实际录入 `96000`，`entered-price` 报价格差异，`total.comparison` 因输入不同为 `INCONCLUSIVE`。若输入一致且两端均显示 `949`，`total.comparison` 为 `PASS`，两端的 `assertions` 都是 `MISMATCH`。表单示例用读回值组成修订。存在行情、费率等外部依赖时，读取对应的实际数据和修订。

## 运行和诊断

在目标项目安装与当前 Fliwright 版本匹配的可选适配器和 Chromium。以下版本与此适配器的 `playwright-core` 依赖对应。

```sh
pnpm add -D @fliwright/target-playwright playwright-core@1.57.0
pnpm exec playwright-core install chromium
pnpm exec fliwright doctor --playwright --strict --json
```

先运行 TypeScript 检查并用 [Vitest 收集检查](./vitest-authoring.md#用例收集与交付) 核对名称和数量。使用 `fliwright run` 连接已初始化 Bridge 的 Flutter App，或用 `--device-id` 运行托管启动。样例走现有项目或环境配置的 VM Service 地址。用例已通过 `fixture.flutterScenario` 选择场景，省略全局 `--scenario` 可避免覆盖其他用例。

```sh
pnpm exec fliwright run \
  --test '.fliwright/tests/order-parity.test.ts' \
  --test-name '^Web 与 Flutter 的订单价格和金额一致$' \
  --json
```

从运行 JSON 的 `data.parity[]` 找到所需 `testId`、`attemptId`、`parityStatus` 和 `reportPath`。报告路径相对于 `data.artifacts.outputDir`，每次 attempt 各有一份 `parity-report.json`。`--recording-mode off` 仍会保留报告。若启用录制且检查点设置了 `screenshot: true`，成功采集的截图会作为附件写入报告。也可在 VS Code Trace View 选中对应 attempt 查看 Parity。

| 状态 | 查看证据 |
| --- | --- |
| `PASS` | 检查预期检查点、两端实际输入和独立断言是否齐全。 |
| `MISMATCH` | 从 `firstDifference` 定位首个明确差异，再看该字段的 `comparison`、`assertions`、原始值和归一化值。 |
| `INCONCLUSIVE` | 看字段的 `code` 和检查点 `inputs`。输入缺失、不稳定或不同，以及未映射的枚举，都可能导致无法比较。 |
| `ERROR` / `CANCELLED` | 看 `targets` 中的问题阶段、`readiness`、字段错误及两端 `cleanup`。保留已采集证据。 |

`createParityTest` 将所有非 `PASS` 状态投影为测试失败。需要移交证据时使用 `pnpm exec fliwright artifacts export RUN_ID --output artifacts/parity --json`。交付时分别记录类型检查、收集结果和实际双端执行结果。
