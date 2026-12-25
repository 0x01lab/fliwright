# 基础测试模板

先选最接近的一种用例结构，再根据真实目标补齐前置状态、操作和断言。按用例需要补充项目尚未提供的 hooks。

| 需求 | 模板 |
| --- | --- |
| 选择起点、重试准备和 Mock 清理方式 | [脚本内生命周期](#脚本内生命周期) |
| 一个前置状态、一种行为 | [单条业务用例](#单条业务用例) |
| 相同场景和行为，多个输入，需要 fixtures | [test.for 参数化](#testfor-参数化) |
| 普通数据逻辑，沿用位置参数风格 | [test.each 参数化](#testeach-参数化) |
| 共用操作，但前置状态不同 | [不同 scenario](#不同-scenario) |
| 提交行为需要同时验证 UI 和请求 | [提交与请求验证](#提交与请求验证) |

## 套用前

- Flutter 测试放 `.fliwright/tests/*.test.ts`，优先使用现有项目 support 导出的 `test` 和 `expect`。下面的 `../support/exio-test.js` 是项目示例。无项目扩展时直接从 `@fliwright/vitest` 导入。
- 场景名、Key、路由、接口和数据均为示例。确认并替换为真实契约；场景须已在项目配置中注册，包含必要的 Mock、认证和入口状态。配置方式见 [scenarios.md](./scenarios.md)，不要靠复制名称假设环境存在。
- 同一个 Flutter app 串行执行。版本、API 签名和收集要求见 [vitest-authoring.md](./vitest-authoring.md)。

## 业务步骤与报告

生成或修改 Flutter 业务用例时，在测试回调中解构 `flow`。先按用户能理解的操作和预期结果划分步骤，再把对应的动作、等待和断言放进同一个 `await flow.step(标题, async () => { ... })`。按实际验证点决定步数。

- 多个独立结果用并列步骤。比如搜索、清空、打开详情分别核对结果。输入、收键盘、等待等连续调用可归在同一步。报告只把最外层步骤列为主行，避免整条用例套一个大步骤。
- 标题沿用用例语言，写成“清空搜索框，确认全部商品重新显示”。省略序号、控件 Key、定位器、路由和接口路径。参数化用例给数据行提供可公开的业务名称，禁止将账号、凭据或请求内容插入标题。
- 标题只描述脚本实际检查的结果。正反向条件都要有对应断言。沿用原有用例 ID、绑定名称和覆盖范围。用例说明 `meta.fliwrightDescription`、日志和注释不能代替可执行步骤。
- 报告读取本次运行录制的标题，无需 AI 或控件词典。修改标题后重新运行才能更新记录。普通 Vitest 单元测试和一次性操作脚本无需套用此结构。

## 脚本内生命周期

让具名场景在每次尝试和重试前准备可复用状态。先查项目 support、fixture 和已有 hooks。需要从首页点击入口且场景尚未导航时，可在适用的 `test.beforeEach` 中调用项目已有的首页方法，例如 Exio 的 `exio.openHome()`。先确认其登录和就绪条件。冷启动、首次使用、深链和指定起点的用例保留被测入口。

按资源归属安排清理，失败和重试时也要等待清理完成。优先撤销本次用例的临时改动。独占测试路由且要保留编辑器规则时，可在 `test.afterEach` 中执行 `await mock.clearRoutes()`。它会删除所有非编辑器路由。只有独占 App 或项目明确要求全部重置时，才使用 `driver.mock.clearFlutterRoutes()`。它也会清除编辑器规则。场景的 mocks 层和 `applyRuleSet` 同样可能全量重置，要求保留现有规则时先选择隔离的 App。清理调用记录与清理路由是两种操作。

依赖规则的临时状态恢复应先于路由清理。清理失败须报告，顺序见 [hooks 规范](./vitest-authoring.md#hooks清理与隔离)。

## 单条业务用例

用于默认的“一个测试验证一个行为”。示例场景在首页建立已登录基线，保留打开账户页这个被测动作。

```typescript
import { test, expect } from '../support/exio-test.js';

test.scenario('home.logged-in')(
  '[ACCOUNT-001] 点击账户入口后显示当前用户资料',
  async ({ page, flow }) => {
    await flow.step('打开账户页，确认显示当前用户资料', async () => {
      await expect(page.getByKey('home.accountButton'), '账户入口可见').toBeVisible();

      await page.getByKey('home.accountButton').click();

      await expect(page.getByKey('account.profile'), '用户资料可见').toBeVisible();
      await expect(
        page.getByKey('account.profile').getByText('Demo User', { exact: true }),
        '显示场景中的当前用户',
      ).toBeVisible();
    });
  },
);
```

容器没有 own text 时定位其实际文字后代；不要直接对 wrapper 使用 `toHaveText`，也不要拼接整棵子树。

## test.for 参数化

相同场景、相同断言、不同输入，优先使用此模板。每行独立准备场景、执行、重试和报告。

```typescript
import { test, expect } from '../support/exio-test.js';

test.scenario('home.logged-in').for([
  { id: 'NAV-001', label: '资产页', entryKey: 'home.assetsButton', targetKey: 'assets.page' },
  { id: 'NAV-002', label: '账户资料页', entryKey: 'home.accountButton', targetKey: 'account.profile' },
] as const)('[$id] 从首页进入$label', async ({ label, entryKey, targetKey }, { page, flow }) => {
  await flow.step(`点击首页入口，确认打开${label}`, async () => {
    await page.getByKey(entryKey).click();

    await expect(page.getByKey(targetKey), `${label}可见`).toBeVisible();
  });
});
```

第一参数是完整数据行，第二参数是 fixtures。用字面量表格与 `$property` / `%s` 等标准标题，不使用顶层 `for` 拼接测试。若已有计划绑定，保持其完整名称，或同步更新绑定。

## test.each 参数化

适合普通数据逻辑的单元测试。本例使用原生 Vitest，不连接 Flutter；应放进项目单元测试目录，而非作为 Flutter E2E。实际使用时导入待测的真实函数，避免只测模板里的恒等关系。

```typescript
import { test, expect } from 'vitest';

// 示例被测函数；在项目中替换为真实业务函数的 import。
function normalizeMessage(input: string): string {
  return input.trim();
}

test.each([
  ['前后空格', '  hello  ', 'hello'],
  ['全为空格', '   ', ''],
] as const)('%s：消息正文归一化', (_label, input, expected) => {
  expect(normalizeMessage(input)).toBe(expected);
});
```

`each` 将数组行展开为位置参数。本例第二参数是 `input`，不是 `{ page }`；需要 Flutter fixtures 时优先使用上面的 `test.for`。

## 不同 scenario

成功和空数据等不同前置条件分别显式声明。共用 helper 接收业务参数，不在 helper 或循环中隐藏测试注册。

```typescript
import { test, expect } from '../support/exio-test.js';
import type { Page } from '@fliwright/core';

async function openAssets(page: Page): Promise<void> {
  await page.getByKey('home.assetsButton').click();
  await expect(page.getByKey('assets.page'), '资产页面可见').toBeVisible();
}

test.scenario('home.assets-funded')('[ASSETS-001] 有余额时显示资产列表', async ({ page, flow }) => {
  await flow.step('打开资产页，确认显示余额列表且无空状态提示', async () => {
    await openAssets(page);

    await expect(page.getByKey('assets.balanceList'), '余额列表可见').toBeVisible();
    await expect(page.getByKey('assets.emptyState'), '不显示空状态').not.toBeVisible();
  });
});

test.scenario('home.assets-empty')('[ASSETS-002] 无余额时显示空状态', async ({ page, flow }) => {
  await flow.step('打开资产页，确认显示空状态且无余额列表', async () => {
    await openAssets(page);

    await expect(page.getByKey('assets.emptyState'), '空状态可见').toBeVisible();
    await expect(page.getByKey('assets.balanceList'), '不显示旧余额').not.toBeVisible();
  });
});
```

两个场景都从首页开始，区别是资产响应。不能在 `.for(rows)` 的外层使用尚不存在的 `row.scenario`；不能进入测试体后才补做场景准备。

## 提交与请求验证

场景准备首页基线与成功响应，测试体从首页进入表单，不预先注入提交后的最终状态。示例契约为 `POST /api/preferences`，请求体是 `{ displayName: string }`；先沿真实接口与解析逻辑核对再替换。

```typescript
import { test, expect } from '../support/exio-test.js';
import { expect as valueExpect } from 'vitest';

test.scenario('preferences.save-success')(
  '[SETTINGS-001] 保存后显示新名称且只提交一次',
  async ({ page, mock, flow }) => {
    await flow.step('打开偏好设置，确认显示名称输入框可见', async () => {
      await page.goto('/settings/preferences');
      await expect(page.getByKey('preferences.nameInput'), '设置表单可见').toBeVisible();
    });

    await flow.step('修改并保存显示名称，确认新名称生效且只提交一次', async () => {
      await page.getByKey('preferences.nameInput').fill('Demo User');
      await page.dismissKeyboard();
      await mock.clearCalls();

      await page.getByKey('preferences.saveButton').click();

      // 此结果必须在响应处理完成后出现，不能只是提交前已存在的页面。
      await expect(page.getByKey('preferences.savedBanner'), '保存完成').toBeVisible();
      await expect(page.getByKey('preferences.savedName'), '显示新名称').toHaveText('Demo User');
      await page.waitForNetworkIdle({ quietMs: 500, timeout: 10_000 });

      const requests = await mock.findCalls({ method: 'POST', path: '/api/preferences' });
      valueExpect(requests.length, '本次操作只提交一次').toBe(1);

      // 仅适用于已经确认记录为 JSON 的接口；不是通用 Dart Map 文本解析器。
      const raw = requests[0].body;
      const body = typeof raw === 'string' ? JSON.parse(raw) : raw;
      valueExpect(body).toMatchObject({ displayName: 'Demo User' });
    });
  },
);
```

`preferences.savedName` 必须定位实际 text 控件；若 Key 在容器上，改为定位它的文字后代。请求体不是可靠 JSON 时使用项目已验证的合同解析器，不用正则猜测。敏感字段不要输出整个请求体。

调用静默只是结果完成后的补充观察窗口；有排队或重试任务时还需等待其完成信号，不能据此证明未来永远没有重复请求。当前操作、记录窗口和次数验证的边界见 [请求断言](./assertions.md#请求断言)。

套用后按 [收集与交付](./vitest-authoring.md#用例收集与交付)检查名称、数量、类型和真实运行结果；模板能够通过类型检查不代表目标业务已验证。
