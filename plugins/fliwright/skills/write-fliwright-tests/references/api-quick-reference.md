# API 速查

单页签名速查表。需要讲解/示例请参考各专题链接。所有签名均取自当前源码 —— 若有冲突，以源码为准。

## `@fliwright/vitest` 导出

```typescript
import { test, expect, createFliwrightTest, defineConfig,
         createFliwrightScript, extendFliwrightTest, script,
         beforeEach, afterEach, beforeAll, afterAll, describe } from '@fliwright/vitest';

// fixture: test('name', async ({ page, driver, flow, mock, assert, agent, aiRuntime, timeline, logger }) => {})
// test.platform('android')('name', handler)
// test.scenario('guest').platform('ios').for(rows)('name', handler)
// fixture: script('name', async ({ page, driver, flow, mock, assert, agent, aiRuntime, timeline, logger }) => {})
// expect(locator, title?): Assertion    // auto-wait + healing + timeline assertion
// createFliwrightTest(config, options?): test     // custom config; options.driverProvider? for tests
// createFliwrightScript(config): script // mode='script', requireAssertions=false
// extendFliwrightTest<TProjectFixtures>(base, fixtures): test // project-specific fixtures
// defineConfig(overrides & { vmServiceUrl }): FliwrightConfig   // fills defaults
//   FliwrightConfig { vmServiceUrl; timeout?: 5000; screenshot?: 'file'|'base64'|'off';
//                     plugins?; ai?; mode?: 'test'|'script'; requireAssertions?; agentPolicy?; timelineDir?; runsRoot?; log? }
```

环境变量：`FLIWRIGHT_VM_URL`、`FLIWRIGHT_VM_SERVICE_URL`、`FLIWRIGHT_RUNS_ROOT`、`FLIWRIGHT_SCREENSHOT_MODE`、
`FLIWRIGHT_FAILURE_TIMEOUT_MS`、
`FLIWRIGHT_TRACE`、`FLIWRIGHT_TRACE_DIR`、
`FLIWRIGHT_LOG_LEVEL`、`FLIWRIGHT_LOG_FORMAT`、`FLIWRIGHT_LOG_OUTPUT`、
`FLIWRIGHT_LOG_FILE`、`FLIWRIGHT_LOG_JSONL`。

## Timeline Fixtures

```typescript
// flow — Timeline node grouping and artifacts
flow.step(title, body, metadata?)
flow.page(title, { route?, metadata? }, body)
flow.page(title, body)
flow.branch(title, metadata, body)
flow.optional(title, { when? }, body)
flow.frame(title, { screenshot?, snapshot?, diagnostics?, metadata? })
flow.manual(title, { message?, timeoutMs?, pollIntervalMs?, metadata?, resumeWhen? })
flow.assertion(title, body, metadata?)

// mock — timeline-aware facade over driver.mock
mock.rules(title, body)
mock.activateRules({ mockDir, routes, clearRoutes?, clearCalls?, assertApplied? })
//   routes: Array<{ path: string; method?: string; rule: string }>
mock.loadRules(mockDir?)
mock.applyRuleSet(config: MockRuleSet): Promise<MockRuleSetReport>
mock.switchRule(endpoint, ruleName, method?)
mock.route(path, response & { method?, id? })
mock.routeFlutter(path, response & { method?, id? })
mock.removeRoute(path, method?)
mock.clearRoutes()
mock.clearCalls()
mock.setPassthrough(enabled)
mock.getCalls(path?)
mock.listRoutes()
mock.listRules()
mock.findCalls({ method?, path?, url?, headers?, body? })
mock.findFlutterCalls({ method?, path?, url?, headers?, body? })

// assert — waits for an app response, then runs Vitest assertions in verify
assert.response(title, { request, verify }, { timeout?, interval?, includeScreenshot?, includeSnapshot? })
// verify: ({ status, body }) => void | Promise<void>

// agent — explicit AI calls recorded as ai-call timeline nodes
agent.ask(titleOrPrompt, request?)
agent.generate<T>(titleOrPrompt, { schema?, fallback?, prompt? })
agent.verify(prompt, { includeScreenshot?, includeSnapshot?, timeoutMs? })
agent.inspect<T>(titleOrPrompt, { schema?, prompt?, includeScreenshot?, includeSnapshot? })

// logger — structured run logs
logger.trace(message, data?)
logger.debug(message, data?)
logger.info(message, data?)
logger.warn(message, data?)
logger.error(message, error?, data?)
logger.success(message, data?)
```

## `page` — `Page`

```typescript
// Locators
page.locator(selector): Locator
page.find(query): Locator
page.getByText(text, opts?): Locator          // { exact?, match?, caseSensitive? }
page.getByKey(key): Locator
page.getByType(type): Locator
page.getBySubtype(subtype): Locator
page.getBySemantics(sem): Locator             // { identifier?, label?, hint?, role?, match?, caseSensitive? }
page.getByTooltip(tooltip): Locator
page.ref(ref): Locator
page.findRef(query): Promise<Locator>         // { text?, containsText?, key?, semanticsLabel?, role?, type? }

// Waiting
page.waitFor(selector, timeoutMs?=5000): Promise<Locator>
page.waitForNew(selector, opts?): Promise<Locator>     // { timeout? }
page.settle(opts?): Promise<void>                       // { timeout? } default 2000
page.waitForNetworkIdle(opts?): Promise<void>           // { quietMs?, timeout? }
page.dismissModal(): Promise<void>
page.dismissKeyboard(): Promise<void>                   // unfocus + native soft-keyboard hide
page.viewport(): Promise<{ width: number; height: number; pixelRatio?: number }>
page.pullToRefresh(opts?): Promise<{ attempts: number; satisfied: boolean }>
//   { start?, startRatio?, viewport?, deltaX?, distance?, distanceRatio?, steps?,
//     maxAttempts?, settleTimeout?, stableFrames?, throwOnSettleTimeout?,
//     throwOnUnsatisfied?, until?: ({ attempt, page }) => boolean|Promise<boolean> }

// Navigation (requires router in FliwrightBridge.init)
page.navigate(path, opts?): Promise<void>     // { extra? }
page.currentRoute(): Promise<string>
page.goBack(): Promise<void>

// Screenshots / snapshots
page.screenshot(opts?): Promise<Buffer>       // { pixelRatio?, mode?: 'auto'|'boundary'|'canvas', rect? }
page.screenshotFullPage(opts?): Promise<Buffer>   // { pixelRatio? }
page.snapshot(opts?): Promise<AgentSnapshotResult> // { depth?, includeRects?, includeProperties? }

// Raw coordinates (outside widget tree)
page.clickAt(x, y): Promise<void>
page.dragFrom(x, y, deltaX, deltaY, opts?): Promise<void>   // { steps? }

// Forms
page.formHelper.analyze(opts?): Promise<FormAnalyzeResult>
page.formHelper.fill(opts?): Promise<FormFillResult>
page.formHelper.fillFields(hints[], opts?): Promise<FormFillResult>
//   FormHelperOptions { scope?, skipObscureFields?, locale?, rulesPath? }
```

## `locator` — `Locator`

```typescript
// Construction / scoping (return new Locator)
loc.locator(selector): Locator                 // descendant
loc.getByText / getByKey / getByType / getBySubtype / getBySemantics / getByTooltip
loc.ancestor(selector): Locator
loc.and(...selectors): Locator
loc.or(...selectors): Locator
loc.nth(index, opts?): Locator                 // { visible? }
loc.first(opts?): Locator                      // { visible? }
loc.last(opts?): Locator                       // { visible? }
loc.filter(criteria: FilterCriteria): Locator
loc.containing(descendant): Locator

// Gestures / input (Promise<void>)
loc.click(opts?)                  // { alignment?, timeout?, waitForAnimations?, settleTimeout? }
loc.clickIfVisible(opts?): Promise<boolean>
loc.doubleClick(opts?) / tripleClick(opts?) / rightClick(opts?)   // { alignment?, timeout? }
loc.hover(opts?) / focus(opts?)                                   // { alignment?, timeout? }
loc.blur(opts?)                                                   // { timeout? }
loc.longPress(opts?)              // { duration?, alignment?, timeout? }
loc.drag(deltaX, deltaY, opts?)   // { steps?, alignment?, timeout? }
loc.dragTo(direction, distance?, opts?)  // 'left'|'right'|'up'|'down'
loc.slideTo(targetX, opts?)       // slider/captcha
loc.pinch(scale, opts?)
loc.type(text, opts?)             // { delay?|charDelay?, timeout? }  append
loc.fill(text, opts?)             // { delay?|charDelay?, timeout? }  replace
loc.clear(opts?)                  // { timeout? }
loc.pressKey(key, opts?)          // { timeout? }
loc.setCheckbox(checked, opts?)   // { timeout? }
loc.check(opts?)                  // { timeout? } alias for setCheckbox(true)
loc.uncheck(opts?)                // { timeout? } alias for setCheckbox(false)
loc.selectOption(value, opts?)    // string|number
loc.scrollIntoView(opts?)         // { alignment?=0.5, duration?=300, timeout? }
loc.scrollIntoViewAndClick(opts?) // { scroll?: scroll opts, click?: click opts }

// Read (no side effect)
loc.count(): Promise<number>
loc.isVisible(): Promise<boolean>
loc.isChecked(): Promise<boolean>             // checked/toggled/selected semantic state
loc.resolve(): Promise<WidgetInfo | undefined>
loc.resolveAll(opts?): Promise<WidgetInfo[]>    // { visible?: 'any'|'hitTestable', strict?, limit? }

// Fast path on pre-resolved widget
loc.fillWithResolved(text, resolved, opts?): Promise<void>
loc.clickResolved(resolved): Promise<void>
```

## `expect` — `Assertion`

```typescript
expect(locator, title?): Assertion
// matchers (options?: { timeout?=5000, title?, includeScreenshot?, includeSnapshot? })
.toBeVisible(options?)
.toHaveText(text, options?)
.toContainText(text, options?)
.toBeEnabled(options?)
.toBeDisabled(options?)
.toBeChecked(options?)
.not          // negation (disables healing)
// raw Vitest for non-locator checks:
import { expect as viExpect } from 'vitest'
```

## `driver.mock` — `MockManager`

```typescript
driver.mock.route(path, response): Promise<void>          // best-effort sync to Flutter store
driver.mock.routeFlutter(path, response): Promise<unknown> // strict (no silent fallback)
driver.mock.addRoute(path, response): Promise<void>        // alias of route
driver.mock.removeRoute(path, method?): Promise<void>
driver.mock.clear(): Promise<void>
driver.mock.clearCalls(): Promise<void>
driver.mock.setPassthrough(enabled): Promise<void>
driver.mock.getCalls(path?): Promise<MockCall[]>
driver.mock.listRoutes(): Promise<{ id, method?, path }[]>
driver.mock.loadRules(mockDir?= '.fliwright/mocks'): Promise<void>
driver.mock.applyRuleSet(config: MockRuleSet): Promise<MockRuleSetReport> // strict full replacement in Flutter
driver.mock.listRules(): { endpoint, method, rules[], activeRule }[]
driver.mock.switchRule(endpoint, ruleName, method?): Promise<void>
driver.mock.startServer(opts?) / stopServer()
driver.mock.controllerUrl: string | null
// MockRouteResponse { status, body, headers?, delay?, method? }
```

共享/Item 场景的完整写法见 [mock-rule-sets.md](./mock-rule-sets.md)。核心类型与
离线解析函数从 `@fliwright/core` 导出：

```typescript
// MockRuleSource { name: string; directory: string; files: string[] }
// MockRuleSelection { source: string; method: string; endpoint: string; rule: string; replace?: boolean }
// MockRuleSet { sources: MockRuleSource[]; rules: MockRuleSelection[]; denyUnmatchedRequests?: boolean }
// MockRuleProvenance { source; directory; file; method; endpoint; rule; contentHash }
// MockRuleSetReport { fingerprint: string; denyUnmatchedRequests: boolean; routes: MockRuleProvenance[] }
resolveMockRuleSet(config: MockRuleSet): Promise<ResolvedMockRuleSet>
// ResolvedMockRuleSet extends the report shape; each route additionally includes response.
```

`resolveMockRuleSet` 校验文件和选择，不连接 App。`applyRuleSet` 清理旧路由、调用记录
和目录库；只激活选择，不提供后续 `switchRule` 目录切换。Vitest 场景 timeline 的
`mockRuleSet` 和直接调用 MockRuntime 的 `ruleSet` 保存来源及内容摘要，不含响应体。

## `driver` — `FliwrightDriver`（原始 / 高级用法）

```typescript
new FliwrightDriver(options?: { plugins?: FliwrightPlugin[] })
driver.connect(vmServiceUrl): Promise<void>     // needs ws://…/ws
driver.dispose(): Promise<void>
driver.page / driver.mock / driver.healing / driver.recorder / driver.state / driver.app
driver.sdkVersion: string | null
driver.sendRequest(method, params?): Promise<unknown>
driver.reloadSources(): Promise<unknown>
driver.listenToDiagnostics(streamIds?): Promise<void>
driver.getDiagnostics(opts?): VMServiceEvent[]
driver.clearDiagnostics(): void
driver.getStateAdapter(name) / getMockAdapter(name) / getFinderStrategy(name) / getHealingStrategy(name)
driver.notifyTestStart(name) / notifyTestEnd(name, result)
```

## `driver.app` — `AppInstance`

```typescript
driver.app.info(): Promise<AppInfo>                                     // ext.fliwright.app.info
driver.app.getSnapshot<T>(): Promise<AppSnapshot & { snapshot: T }>     // ext.fliwright.app.snapshot
driver.app.listCapabilities(): Promise<AppCapabilityDescriptor[]>       // ext.fliwright.app.capabilities
driver.app.hasCapability(name): Promise<boolean>
driver.app.getCapability<T>(name): Promise<AppCapabilityProxy<T> | undefined>
driver.app.invoke<TIn, TOut>(capability, method, input?): Promise<TOut> // ext.fliwright.app.invoke
driver.app.capability<T>(name): AppCapabilityProxy<T>   // typed proxy: anyMethod(input) -> invoke(name, 'anyMethod', input)
//   AppInfo { id; name?; environment?; capabilities: string[] }
//   AppCapabilityDescriptor { name; description?; methods: string[] }
//   AppCapabilityProxy<T> = T & { invoke(method, input?): Promise<unknown> }
```

## `fliwright` CLI

命令和参数统一由 registry 生成的 [CLI 命令索引](../../fliwright-cli-workflows/references/commands/index.md) 维护；本页只收录 TypeScript API。按任务读取对应命令页，使用 `fliwright schema <command.path> --json` 检查安装版本的精确输入。

直接 Vitest 的 runner 配置见 [快速开始](./getting-started.md)，可复用环境与认证准备见 [scenarios.md](./scenarios.md)。

## 选择器字符串格式

`text=` · `textContains=` · `key=` · `type=`/`byType=` · `subtype=` · `tooltip=` · `semantics=`
· `role=` · 纯字符串（精确匹配文案） · `RegExp`。

## Bridge 能力（所需扩展）

| 功能 | 扩展 |
| --- | --- |
| snapshot/findRef/snap/observe | `ext.fliwright.snap` |
| 所有 Locator 动作、可操作性 | `ext.fliwright.action` |
| resolve/count/isVisible | `ext.fliwright.resolve` |
| formHelper/extractForm | `ext.fliwright.extractForm` |
| screenshot | `ext.fliwright.screenshot` |
| mocks | `ext.fliwright.mock.*` |
| app 身份/能力 | `ext.fliwright.app.info` / `.snapshot` / `.capabilities` / `.invoke` |
| click/dragFrom（原始） | `ext.fliwright.click` / `ext.fliwright.dragFrom` |
| 导航 | `ext.fliwright.navigate` / `.currentRoute` / `.goBack` |
| settle | `ext.fliwright.settle` |
| 旧版扁平快照 | `ext.fliwright.snapshot`（较旧的 bridge） |
