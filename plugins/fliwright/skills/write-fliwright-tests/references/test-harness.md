# 测试框架：`@fliwright/vitest`

如何把 driver 接到你的测试里。**普通测试优先用默认 `test` fixture，自动化脚本优先用 `script` fixture**；只有在需要自定义配置时才用
`createFliwrightTest`，只有在自定义插件 / 原始扩展 / 旧桥接兼容时才用裸 `FliwrightDriver`。

## 导入

```typescript
import { test, script, expect } from '@fliwright/vitest';
```

包里还重新导出了：`expect`、`createFliwrightTest`、`createFliwrightScript`、`defineConfig`、`beforeEach`、
`extendFliwrightTest`、`afterEach`、`beforeAll`、`afterAll`、`describe`。

## Runner 与场景配置

直接运行 Vitest 时先在 `vitest.config.ts` 合并 `fliwrightPreset(projectConfig)`；它安装 fixture 所需的 runner 和 recovery reporter。完整配置见 [快速开始](./getting-started.md)。CLI `run` 自行安装 runner，并提供汇总结果；直接 Vitest 使用 preset 也会持久化 attempt 工件。

复用环境用 `TestScenario`，在 `fliwright.config.ts` 声明，再通过 `test.scenario(name)` 或 CLI `run --scenario` 选择。每个 attempt/retry 都会重新准备，认证由 app-owned `auth.seedLoggedIn` / `auth.getStatus` 完成。配置、组合和首帧隔离示例见 [scenarios.md](./scenarios.md)。

## 默认的 `test` fixture

```typescript
test('name', async ({ page, driver, flow, mock, agent, aiRuntime, timeline, logger }) => { /* … */ });
script('name', async ({ page, driver, flow, mock, agent, aiRuntime, timeline, logger }) => { /* … */ });
```

它替你做的事：

| 关注点 | 行为 |
| --- | --- |
| VM URL | 读 `process.env.FLIWRIGHT_VM_URL`，兜底 `FLIWRIGHT_VM_SERVICE_URL`；HTTP→WS 转换自动完成 |
| Driver | 每进程一个**共享** `FliwrightDriver`，懒创建并连接 |
| Fixtures | 提供 `{ page, driver, flow, mock, agent, aiRuntime, timeline, logger }`。`flow`、`mock`、`agent` 和 locator `expect` 都会写入 timeline；`logger` 写结构化运行日志。`script` 与 `test` 类似，但 mode 是 `script` 且不要求 assertion。 |
| 诊断信息 | 启动 `driver.listenToDiagnostics()`，把日志/stderr 收集进失败报告 |
| 失败上下文 | 每个 test attempt 在运行工件目录中保存断言详情 + 控件树 + 截图 + 诊断信息 + 源码 + 自愈建议 |
| Trace | 当 `FLIWRIGHT_TRACE_DIR` + `FLIWRIGHT_TRACE` 被设置时，按动作记录 trace（见 [driver-lifecycle.md](./driver-lifecycle.md)） |
| 截图模式 | 由 `FLIWRIGHT_SCREENSHOT_MODE` 控制 |
| Timeline | 每次 attempt 写 `<runsRoot>/<runId>/tests/<testId>/attempts/<attemptId>/timeline.json`；失败节点会带 agent-visible failure 和 artifact refs |
| Logs | 默认写 `<runsRoot>/<runId>/logs/events.jsonl`；需要实时输出时配置 `FLIWRIGHT_LOG_OUTPUT=stderr,jsonl-file` |

`mock` fixture 是 timeline-aware 的 mock facade；需要底层能力时再退回 `driver.mock`：

```typescript
import { test } from '@fliwright/vitest';
import { expect as viExpect } from 'vitest';

test('submits through mocked API', async ({ page, flow, mock }) => {
  await mock.rules('Mock login API', async () => {
    await mock.clearRoutes();
    await mock.clearCalls();
    await mock.route('/api/login', { method: 'POST', status: 200, body: { token: 't' } });
  });
  await flow.step('Submit the login form and verify a sign-in request was sent', async () => {
    await page.getByKey('loginButton').click();
    const calls = await mock.findCalls({ method: 'POST', path: '/api/login' });
    viExpect(calls.length).toBeGreaterThanOrEqual(1);
  });
});
```

多条 mock JSON rule 切换优先使用 `mock.activateRules(...)`，它会加载规则、切换 route、校验应用结果并清空 calls：

```typescript
await mock.activateRules({
  mockDir: '.fliwright/mocks',
  routes: [
    { path: '/api/v1/user/info', method: 'POST', rule: 'kyc-completed' },
    { path: '/server/config.json', method: 'GET', rule: 'not-under-maintenance' },
  ],
});
```

## `script` fixture

Use `script` for automation that drives an app but is not primarily a CI assertion suite: account registration, data seeding, cleanup, or CLI-recorded script cleanup.

```typescript
import { script } from '@fliwright/vitest';

script('fill registration form', async ({ page, flow, agent }) => {
  await flow.page('Open registration', { route: '/register' }, async () => {
    await page.navigate('/register');
  });
  const user = await agent.generate('Generate registration data', {
    fallback: { phone: '13800138000', password: 'Passw0rd!' },
  });
  await flow.step('Fill phone', async () => {
    await page.getByText('请输入手机号').fill((user as { phone: string }).phone);
  });
  await flow.frame('Filled form', { screenshot: true, snapshot: true });
});
```

See [timeline-native.md](./timeline-native.md) for all `flow`/`mock`/`agent` APIs and timeline-aware `expect`.

## `logger` fixture

Use `logger` for progress and structured diagnostics, especially in long-running `script` automation:

```typescript
script('fill registration form', async ({ page, logger }) => {
  logger.info('Open registration page');
  await page.navigate('/register');
  logger.success('Registration page opened', { route: '/register' });
});
```

`logger` supports `trace` / `debug` / `info` / `warn` / `error` / `success` methods and writes JSONL by default. See [logging.md](./logging.md).

## 自定义配置：`createFliwrightTest` + `defineConfig`

当某个文件必须写死/变换 VM URL、改超时、或关掉截图时用。

```typescript
import { createFliwrightTest, defineConfig, expect } from '@fliwright/vitest';

const test = createFliwrightTest(defineConfig({
  vmServiceUrl: process.env.FLIWRIGHT_VM_URL ?? '',
  timeout: 10_000,
  screenshot: 'file',
}));
```

`FliwrightConfig` 结构：

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `vmServiceUrl` | `string` | *(必填)* | HTTP 或 WS URL；会被转成 `ws://…/ws` |
| `plugins` | `FliwrightPlugin[]` | *(未设)* | 注入 shared `FliwrightDriver` 的插件。缓存 key 包含插件对象身份，插件变化会重建 driver。 |
| `timeout` | `number` | `5000` | 默认断言 / 失败超时，单位 ms |
| `screenshot` | `'file' \| 'base64' \| 'off'` | `'file'` | 失败截图如何序列化 |
| `ai` | `AiRuntimeConfig` | *(未设)* | AI runtime 配置（`provider`、`cache`、`timeoutMs`、`artifactsDir`、…）。支撑 `aiRuntime` fixture 和自愈。见 [ai.md](./ai.md)。 |
| `mode` | `'test' \| 'script'` | `'test'` | 写入 timeline 的运行模式 |
| `requireAssertions` | `boolean` | `false` | 为 `true` 时，测试结束前必须至少有一个 locator `expect(...).to*` timeline assertion node |
| `agentPolicy` | `AgentPolicy` | *(未设)* | 主动/被动 agent 策略 |
| `timelineDir` | `string` | `process.cwd()` | 兼容的项目目录输入；新配置优先使用 `projectRoot` |
| `projectRoot` | `string` | 当前项目 | 项目根目录；默认工件根为 `~/.fliwright/<project-path>/runs`，路径编码见 [CLI conventions](../../fliwright-cli-workflows/references/commands/common.md#ci-evidence) |
| `runsRoot` | `string` | *(未设)* | 显式工件根目录；相对路径基于项目解析。CLI/env/preset 的优先级见 [CLI conventions](../../fliwright-cli-workflows/references/commands/common.md#ci-evidence) |
| `scenarios` | `Record<string, TestScenario>` | *(未设)* | 命名组合环境，见 [scenarios.md](./scenarios.md) |
| `defaultScenario` | `string` | *(未设)* | 为所有 attempt 选择场景；必须与 `test.scenario(name)` 的显式选择一致 |
| `scenarioMode` | `'attach' \| 'managed-start'` | `'attach'` | 首帧隔离还需要 managed launch 与 app 侧 waiting bootstrap |
| `log` | `FliwrightLogConfig` | `{ outputs: ['jsonl-file'] }` | 结构化日志 level、format、outputs 和路径。见 [logging.md](./logging.md)。 |

```typescript
export function defineConfig(overrides: Partial<FliwrightConfig> & { vmServiceUrl: string }): FliwrightConfig
```

`defineConfig` 填入默认值（`timeout: 5000`、`screenshot: 'file'`）并应用你的覆盖。

## 项目级 fixture：`extendFliwrightTest`

当一个 app 的测试反复出现打开首页、关闭业务弹窗、批量启用 mock、读取 provider、下拉刷新直到接口命中等逻辑时，把这些能力放进 `.fliwright/support/<app>-test.ts`，测试文件只导入该 support module 的 `test`/`expect`。

```typescript
import { createFliwrightTest, defineConfig, extendFliwrightTest } from '@fliwright/vitest';
import type { FliwrightLogger, MockRuntime, Page } from '@fliwright/core';

class AppRuntime {
  constructor(private readonly ctx: { page: Page; mock: MockRuntime; logger: FliwrightLogger }) {}

  async closeOptionalAlert() {
    await this.ctx.page.getByKey('businessAlert.closeButton').clickIfVisible({
      timeout: 1_500,
      waitForAnimations: true,
    });
  }

  async refreshHomeUntilUserInfo() {
    await this.ctx.mock.clearCalls();
    await this.ctx.page.pullToRefresh({
      maxAttempts: 3,
      throwOnUnsatisfied: true,
      until: async () => (await this.ctx.mock.getCalls('/api/v1/user/info')).length > 0,
    });
  }
}

const base = createFliwrightTest(defineConfig({
  vmServiceUrl: process.env.FLIWRIGHT_VM_URL ?? process.env.FLIWRIGHT_VM_SERVICE_URL ?? '',
}));

export const test = extendFliwrightTest<{ app: AppRuntime }>(base, {
  app: async ({ page, mock, logger }, use) => {
    await use(new AppRuntime({ page, mock, logger }));
  },
});
export { expect } from '@fliwright/vitest';
```

## Hooks

安装版本支持时，在实际使用的 `test` 上注册 hooks，继承基础或项目扩展的 fixture 类型：

```typescript
import { test } from '@fliwright/vitest';

test.beforeEach(({ logger }) => {
  logger.info('Starting test');
  return () => {
    logger.info('Finished test');
  };
});
```

项目有扩展 fixture 时，从 `.fliwright/support/*-test.ts` 导入 `test`，使用 `test.beforeEach` / `test.afterEach`。可复用基线仍交给命名场景。

本包顶层导出的 `beforeEach` / `afterEach` 包装器只声明 `{ page }` 上下文类型；`beforeAll` / `afterAll` 从 Vitest 原样重新导出，没有每条测试的 Fliwright 上下文。`describe` 也被重新导出。cleanup 的顺序与状态恢复见 [Vitest 生命周期](./vitest-authoring.md#hooks清理与隔离)。

## `expect`（Fliwright 断言）

`expect(locator, title?)` 返回一个 `Assertion`（Playwright 风格的自动等待）。它从测试上下文里取出活动的 driver，所以自愈、timeline assertion 和失败捕获自动挂上：

```typescript
await expect(page.getByText('Welcome'), 'Welcome is shown').toBeVisible();
await expect(page.getByKey('submit'), 'Submit is enabled').toBeEnabled({ timeout: 10_000 });
await expect(page.getByText('Saved'), 'Saved text is rendered').toContainText('Saved');
await expect(page.getByKey('passwordError'), 'Password error is hidden').not.toBeVisible();
```

如果想在 Fliwright 封装之外做原始布尔判断，导入 Vitest 的 `expect`：

```typescript
import { expect as viExpect } from 'vitest';
viExpect(await page.getByText('Ready').count()).toBe(1);
```

完整匹配器列表和行为 → [assertions.md](./assertions.md)。

请求、route、provider 等非 locator 检查使用对应 fixture 读取数据后交给 Vitest `expect`。不要为 locator 检查引入第二套断言语法。

## 环境变量参考

| 变量 | 用途 |
| --- | --- |
| `FLIWRIGHT_VM_URL` | Flutter VM Service URL（HTTP 或 WS）。主用。 |
| `FLIWRIGHT_VM_SERVICE_URL` | 上面 URL 的兼容别名。 |
| `FLIWRIGHT_SCREENSHOT_MODE` | `file` \| `base64` \| `off`。供默认 `test` 使用。 |
| `FLIWRIGHT_FAILURE_TIMEOUT_MS` | 默认 `test` 的单测试失败/断言超时。 |
| `FLIWRIGHT_TRACE` | Trace 模式：`full` \| `on-failure` \| `off`。 |
| `FLIWRIGHT_TRACE_DIR` | 写单测试 trace 产物的目录。 |
| `FLIWRIGHT_LOG_LEVEL` | 日志最低级别：`trace` \| `debug` \| `info` \| `warn` \| `error` \| `success`。 |
| `FLIWRIGHT_LOG_FORMAT` | `pretty` \| `compact` \| `jsonl` \| `silent`。 |
| `FLIWRIGHT_LOG_OUTPUT` | 逗号分隔输出：`stderr`、`stdout`、`file`、`jsonl-file`。默认 `jsonl-file`。 |
| `FLIWRIGHT_LOG_FILE` | 普通文件日志路径，支持 `{runDir}`。 |
| `FLIWRIGHT_LOG_JSONL` | JSONL 日志路径，支持 `{runDir}`。 |
| `FLIWRIGHT_AI_PROVIDER` | AI provider：`mock` \| `claude` \| `codex` \| `custom-cli` \| `none`（默认 `none`）。见 [ai.md](./ai.md)。 |
| `FLIWRIGHT_AI_ENABLED` | `true` \| `false`（默认：`provider !== 'none'`）。 |
| `FLIWRIGHT_AI_TIMEOUT_MS` | 单次 AI 调用超时（默认 `60000`）。 |
| `FLIWRIGHT_AI_CACHE` | `off` \| `read` \| `write` \| `read-write`（默认 `off`）。 |
| `FLIWRIGHT_AI_ARTIFACTS_DIR` | AI prompt/响应产物写入位置（默认 `.fliwright/ai`）。 |
| `FLIWRIGHT_AI_COMMAND` / `FLIWRIGHT_AI_ARGS` | `claude`/`codex`/`custom-cli` provider 的命令 + 逗号分隔参数。 |

## 没有就自动跳过

需要活动 app 的测试应当在没配 URL 时干净地跳过，这样套件在 CI 里仍然能跑：

```typescript
// e2e — skips the whole suite unless a VM URL is present
const hasVmUrl = Boolean(process.env.FLIWRIGHT_VM_URL ?? process.env.FLIWRIGHT_VM_SERVICE_URL);
const liveTest = test.skipIf(!hasVmUrl);

liveTest('fills the form', async ({ page }) => { /* … */ });
```

或者包一层 `describe`：

```typescript
describe.skipIf(!vmServiceUrl)('App live E2E', () => { /* … */ });
```

## 何时绕过 fixture

只有当你需要以下场景时，才用裸 `FliwrightDriver`（见 [driver-lifecycle.md](./driver-lifecycle.md)）：

- **自定义插件**，传给 `new FliwrightDriver({ plugins: [...] })`，
- **原始 VM Service 扩展**（`ext.fliwright.extractForm`、`ext.fliwright.snapshot`）——通常是旧桥接，
- **刻意要更底层**的坐标/扩展测试。

务必在 `afterAll` 里调 `await driver.dispose()`。
