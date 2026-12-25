import { describe, it, expect, vi } from 'vitest';
import { Page } from '../src/Page.js';
import { RunSession } from '../src/RunSession.js';

function createMockSendRequest(responses: Record<string, unknown>) {
  return vi.fn().mockImplementation((method: string, params?: Record<string, unknown>) => {
    if (method === 'ext.fliwright.resolve') {
      return responses['resolve'] ?? { matches: [], widgets: [], count: 0 };
    }
    return responses[method] ?? {};
  });
}

describe('Page', () => {
  it('passes coordinate drag duration in milliseconds without changing step defaults', async () => {
    const sendRequest = createMockSendRequest({ 'ext.fliwright.dragFrom': { success: true } });
    await new Page(sendRequest).dragFrom(10, 20, 0, -240, { duration: 1281.008 });
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.dragFrom', {
      x: '10', y: '20', deltaX: '0', deltaY: '-240', steps: '20', duration: '1281.008',
    });
  });

  it('records navigation and coordinate gestures as logical actions', async () => {
    const sendRequest = vi.fn().mockImplementation(async (method: string) => {
      if (method === 'ext.fliwright.navigate') return { success: true };
      if (method === 'ext.fliwright.click') return { success: true };
      return { success: true };
    });
    const session = new RunSession({ runId: 'run-page', testId: 'page-test', testName: 'page' });
    const page = new Page(sendRequest, { runSession: session });

    await page.navigate('/details');
    await page.clickAt(10, 20);
    const result = await session.finish({ status: 'passed', evidenceStatus: 'complete' });
    expect(result.operations.map((operation) => operation.title)).toEqual([
      'Navigate to /details',
      'Click at (10, 20)',
    ]);
  });

  it('records bridge-level navigation errors as failed actions', async () => {
    const session = new RunSession({ runId: 'run-page-fail', testId: 'page-test', testName: 'page' });
    const page = new Page(vi.fn().mockResolvedValue({ success: false, error: 'route missing' }), { runSession: session });
    await expect(page.navigate('/missing')).rejects.toThrow('route missing');
    const result = await session.finish({ status: 'failed', evidenceStatus: 'complete' });
    expect(result.operations[0]).toMatchObject({ outcome: 'failed', kind: 'action' });
  });

  it('returns a Locator from locator()', () => {
    const page = new Page(createMockSendRequest({}));
    const locator = page.locator('text=Login');
    expect(locator).toBeDefined();
  });

  it('returns a ref Locator from ref()', async () => {
    const sendRequest = createMockSendRequest({
      'ext.fliwright.action': { success: true },
    });
    const page = new Page(sendRequest);

    await page.ref('e7').click();

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.action', {
      action: 'tap',
      ref: 'e7',
      alignment: 'center',
    });
  });

  it('waitFor resolves when widget appears', async () => {
    let callCount = 0;
    const sendRequest = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount >= 2) {
        return { widgets: [{ id: '1', type: 'Text', text: 'Hello', rect: { x: 0, y: 0, width: 100, height: 50 }, properties: {} }], count: 1 };
      }
      return { widgets: [], count: 0 };
    });

    const page = new Page(sendRequest);
    const locator = await page.waitFor('text=Hello', 2000);
    expect(locator).toBeDefined();
    const count = await locator.count();
    expect(count).toBe(1);
  });

  it('waitFor throws on timeout', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ widgets: [], count: 0 });
    const page = new Page(sendRequest);
    await expect(page.waitFor('text=Never', 200)).rejects.toThrow('"match":{"text":"Never"}');
  });

  it('snapshot calls snap extension with string options', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      snapshot: '- button "Submit" [ref=e1]\n',
      groupId: 'snapshot-1',
      refs: [{ ref: 'e1', role: 'button', label: 'Submit', type: 'Semantics' }],
      count: 1,
    });
    const page = new Page(sendRequest);

    const result = await page.snapshot({
      depth: 4,
      includeRects: false,
      includeProperties: true,
    });

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.snap', {
      depth: '4',
      includeRects: 'false',
      includeProperties: 'true',
    });
    expect(result.refs[0].ref).toBe('e1');
  });

  it('context calls the timeline context extension', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      route: { location: '/register' },
      focused: { ref: 'e1', role: 'textbox', label: 'Email' },
    });
    const page = new Page(sendRequest);

    const context = await page.context();

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.context', {});
    expect(context.route?.location).toBe('/register');
  });

  it('keyboard returns the soft keyboard state from bridge context', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      keyboard: { visible: true, insetBottom: 301 },
    });
    const page = new Page(sendRequest);

    await expect(page.keyboard()).resolves.toEqual({
      visible: true,
      insetBottom: 301,
    });
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.context', {});
  });

  it('sourceMap calls the source map extension with string options', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      success: true,
      widgetCreationTracked: true,
      nodes: [
        {
          type: 'ElevatedButton',
          label: 'Submit',
          source: { file: 'lib/home_page.dart', line: 12, column: 8 },
        },
      ],
      candidateFiles: ['lib/home_page.dart'],
      count: 1,
    });
    const page = new Page(sendRequest);

    const result = await page.sourceMap({
      includeFramework: false,
      includeRects: true,
      includeProperties: true,
      limit: 10,
    });

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.sourceMap', {
      includeFramework: 'false',
      includeRects: 'true',
      includeProperties: 'true',
      limit: '10',
    });
    expect(result.candidateFiles).toEqual(['lib/home_page.dart']);
  });

  it('captureFrame forwards capture options', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      frameId: 'frame-1',
      capturedAt: '2026-06-18T00:00:00.000Z',
    });
    const page = new Page(sendRequest);

    await page.captureFrame({ screenshot: true, snapshot: false, diagnostics: true });

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.captureFrame', {
      screenshot: 'true',
      snapshot: 'false',
      diagnostics: 'true',
    });
  });

  it('pairs tab selection with the captured viewport', async () => {
    const navigation = { index: 2, count: 4 };
    const send = vi.fn().mockResolvedValue({ success: true, screenshot: 'cG5n', navigation });
    const observed = vi.fn();
    const dimensions = vi.fn();
    send.mockResolvedValue({ success: true, screenshot: 'cG5n', navigation, width: 440, height: 956, pixelRatio: 1 });
    await new Page(send).screenshot({ onNavigation: observed, onCapture: dimensions });
    expect(dimensions).toHaveBeenCalledWith(expect.objectContaining({ viewportWidth: 440, viewportHeight: 956, captureScale: 1 }));
    expect(observed).toHaveBeenCalledWith(navigation);
    expect(send).toHaveBeenCalledWith('ext.fliwright.screenshot', expect.objectContaining({ includeNavigation: 'true' }));
  });

  it('screenshot uses the unified fliwright viewport capture extension', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      success: true,
      format: 'png',
      screenshot: Buffer.from('png').toString('base64'),
    });
    const page = new Page(sendRequest);

    const result = await page.screenshot({ pixelRatio: 2, waitForAnimations: true, settleTimeout: 1500 });

    expect(result.toString()).toBe('png');
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.screenshot', {
      pixelRatio: '2',
      waitForAnimations: 'true',
      settleTimeout: '1500',
    });
  });

  it('returns the stitched full-page PNG from the bridge', async () => {
    const sendRequest = vi.fn(async (method: string) => method === 'ext.fliwright.handshake'
      ? { bridgeCapabilities: { fullPageScreenshot: true } }
      : { success: true, screenshot: Buffer.from('long-png').toString('base64') });
    const page = new Page(sendRequest);
    expect((await page.screenshotFullPage({ pixelRatio: 2 })).toString()).toBe('long-png');
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.screenshot', { fullPage: 'true', pixelRatio: '2' });
  });

  it('supports fullPage through screenshot and rejects incomplete captures', async () => {
    const sendRequest = vi.fn(async (method: string) => method === 'ext.fliwright.handshake'
      ? { bridgeCapabilities: { fullPageScreenshot: true } }
      : { success: false, error: 'Full-page screenshot exceeds maxHeight' });
    const page = new Page(sendRequest);
    await expect(page.screenshot({ fullPage: true, scrollable: 'key=feed', maxHeight: 5000 }))
      .rejects.toThrow('exceeds maxHeight');
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.screenshot', {
      pixelRatio: '1.0', fullPage: 'true', scrollable: 'key=feed', maxHeight: '5000',
    });
    sendRequest.mockClear();
    await expect(page.screenshot({ fullPage: true, rect: { x: 0, y: 0, width: 10, height: 10 } }))
      .rejects.toThrow('rect');
    expect(sendRequest).not.toHaveBeenCalled();
  });

  it('rejects an outdated bridge before it can scroll and return legacy segments', async () => {
    const sendRequest = vi.fn(async (method: string) => method === 'ext.fliwright.handshake'
      ? { bridgeCapabilities: { rootRenderViewScreenshot: true } }
      : { success: true, segments: ['first-screen', 'second-screen'], segmentCount: 2 });
    await expect(new Page(sendRequest).screenshot({ fullPage: true }))
      .rejects.toThrow('Update fliwright_bridge in the Flutter app');
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.handshake', { protocolVersion: '2' });
    expect(sendRequest).not.toHaveBeenCalledWith('ext.fliwright.screenshot', expect.anything());
  });

  it('viewport returns logical dimensions from the screenshot extension', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      success: true,
      width: 390,
      height: 844,
      pixelRatio: 1,
      screenshot: Buffer.from('png').toString('base64'),
    });
    const page = new Page(sendRequest);

    await expect(page.viewport()).resolves.toEqual({
      width: 390,
      height: 844,
      pixelRatio: 1,
    });

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.screenshot', {
      pixelRatio: '1.0',
      waitForFrame: 'false',
    });
  });

  it('query serializes normalized bridge queries', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      matches: [{ ref: 'e1', role: 'button', label: 'Next', enabled: true }],
      count: 1,
    });
    const page = new Page(sendRequest);

    const result = await page.query({ text: 'Next', role: 'button' }, { visible: 'hitTestable', limit: 1 });

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.query', {
      query: JSON.stringify({ text: 'Next', role: 'button' }),
      visible: 'hitTestable',
      limit: '1',
    });
    expect(result.count).toBe(1);
  });

  it('serializes ref queries and rejects bridge errors', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      success: false,
      error: 'Unknown or stale ref: e99',
    });
    const page = new Page(sendRequest);

    await expect(page.query({ ref: 'e99' }, { visible: 'hitTestable' }))
      .rejects.toThrow('query failed: Unknown or stale ref: e99');
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.query', {
      query: JSON.stringify({ ref: 'e99' }),
      visible: 'hitTestable',
    });
  });

  it('dismissModal sends a page-level action', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await page.dismissModal();

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.action', {
      action: 'dismissModal',
    });
  });

  it('dismissKeyboard sends a page-level action', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await page.dismissKeyboard();

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.action', {
      action: 'dismissKeyboard',
    });
  });

  it('waitForNetworkIdle sends quiet and timeout options', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await page.waitForNetworkIdle({ quietMs: 250, timeout: 2000 });

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.action', {
      action: 'waitForNetworkIdle',
      quietMs: '250',
      timeout: '2000',
    });
  });

  it('settle sends stable frame options and throws on settle timeout when requested', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      success: true,
      timedOut: true,
      settledAfterMs: 250,
    });
    const page = new Page(sendRequest);

    await expect(page.settle({
      timeout: 250,
      stableFrames: 4,
      throwOnTimeout: true,
    })).rejects.toThrow('settle timed out after 250ms');

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.settle', {
      timeout: '250',
      stableFrames: '4',
    });
  });

  it('pullToRefresh retries drag and settle until the condition passes', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);
    let attempts = 0;

    const result = await page.pullToRefresh({
      maxAttempts: 3,
      start: { x: 120, y: 140 },
      distance: 260,
      steps: 12,
      settleTimeout: 500,
      until: async () => {
        attempts += 1;
        return attempts === 2;
      },
    });

    expect(result).toEqual({ attempts: 2, satisfied: true });
    expect(sendRequest).toHaveBeenNthCalledWith(1, 'ext.fliwright.dragFrom', {
      x: '120',
      y: '140',
      deltaX: '0',
      deltaY: '260',
      steps: '12',
    });
    expect(sendRequest).toHaveBeenNthCalledWith(2, 'ext.fliwright.settle', {
      timeout: '500',
    });
    expect(sendRequest).toHaveBeenNthCalledWith(3, 'ext.fliwright.dragFrom', {
      x: '120',
      y: '140',
      deltaX: '0',
      deltaY: '260',
      steps: '12',
    });
    expect(sendRequest).toHaveBeenNthCalledWith(4, 'ext.fliwright.settle', {
      timeout: '500',
    });
  });

  it('pullToRefresh infers a viewport-relative gesture when no start point is provided', async () => {
    const sendRequest = vi.fn().mockImplementation((method: string) => {
      if (method === 'ext.fliwright.screenshot') {
        return {
          success: true,
          width: 390,
          height: 844,
          pixelRatio: 1,
          screenshot: Buffer.from('png').toString('base64'),
        };
      }
      return { success: true };
    });
    const page = new Page(sendRequest);

    await page.pullToRefresh({ maxAttempts: 1 });

    expect(sendRequest).toHaveBeenNthCalledWith(1, 'ext.fliwright.screenshot', {
      pixelRatio: '1.0',
      waitForFrame: 'false',
    });
    expect(sendRequest).toHaveBeenNthCalledWith(2, 'ext.fliwright.dragFrom', {
      x: '195',
      y: '152',
      deltaX: '0',
      deltaY: '287',
      steps: '20',
    });
  });

  it('pullToRefresh can fail softly when the condition is not satisfied', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await expect(page.pullToRefresh({
      maxAttempts: 2,
      throwOnUnsatisfied: false,
      until: async () => false,
    })).resolves.toEqual({ attempts: 2, satisfied: false });

    expect(sendRequest.mock.calls.filter((call) => call[0] === 'ext.fliwright.dragFrom')).toHaveLength(2);
  });

  it('pullToRefresh keeps settle timeout failures separate from an unsatisfied condition', async () => {
    const sendRequest = vi.fn().mockImplementation((method: string) => {
      if (method === 'ext.fliwright.settle') {
        return { success: true, timedOut: true, settledAfterMs: 250 };
      }
      return { success: true };
    });
    const page = new Page(sendRequest);

    await expect(page.pullToRefresh({
      maxAttempts: 1,
      throwOnUnsatisfied: false,
      throwOnSettleTimeout: true,
      until: async () => false,
    })).rejects.toThrow('settle timed out after 250ms');
  });

  it('pullToRefresh throws when the condition is still not satisfied by default', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await expect(page.pullToRefresh({
      maxAttempts: 1,
      until: async () => false,
    })).rejects.toThrow('pullToRefresh condition was not satisfied after 1 attempt');
  });

  it('goto navigates and waits for the destination to settle by default', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await page.goto('/login', {
      extra: { from: 'test' },
      settleTimeout: 4000,
      stableFrames: 2,
    });

    expect(sendRequest).toHaveBeenNthCalledWith(1, 'ext.fliwright.navigate', {
      path: '/login',
      extra: JSON.stringify({ from: 'test' }),
    });
    expect(sendRequest).toHaveBeenNthCalledWith(2, 'ext.fliwright.settle', {
      timeout: '4000',
      stableFrames: '2',
    });
  });

  it('goto can wait for a selector before settling', async () => {
    const sendRequest = vi.fn().mockImplementation((method: string) => {
      if (method === 'ext.fliwright.resolve') {
        return {
          matches: [{ id: '1', type: 'Text', text: 'Login', rect: { x: 0, y: 0, width: 100, height: 20 } }],
          count: 1,
        };
      }
      return { success: true };
    });
    const page = new Page(sendRequest);

    await page.goto('/login', {
      waitFor: { text: 'Login' },
      waitForTimeout: 1000,
      settleTimeout: 1500,
    });

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.resolve', expect.objectContaining({
      selector: expect.stringContaining('"text":"Login"'),
    }));
    expect(sendRequest).toHaveBeenLastCalledWith('ext.fliwright.settle', {
      timeout: '1500',
    });
  });

  it('resetRouteStack resets through the bridge and waits for stability', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await page.resetRouteStack('/dashboard', {
      extra: { id: 42 },
      waitUntil: 'settled',
      settleTimeout: 3500,
    });

    expect(sendRequest).toHaveBeenNthCalledWith(1, 'ext.fliwright.resetRouteStack', {
      path: '/dashboard',
      extra: JSON.stringify({ id: 42 }),
    });
    expect(sendRequest).toHaveBeenNthCalledWith(2, 'ext.fliwright.settle', {
      timeout: '3500',
    });
  });

  it('resetToHome resets to slash by default without settling when requested', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await page.resetToHome({ waitUntil: 'none' });

    expect(sendRequest).toHaveBeenCalledTimes(1);
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.resetRouteStack', {
      path: '/',
    });
  });

  it('findRef returns a ref locator from the current snapshot', async () => {
    const sendRequest = vi.fn().mockImplementation((method: string) => {
      if (method === 'ext.fliwright.snap') {
        return {
          snapshot: '- button "Submit" [ref=e1]\n',
          groupId: 'snapshot-1',
          refs: [
            { ref: 'e1', role: 'button', label: 'Submit', type: 'Semantics' },
          ],
          count: 1,
        };
      }
      return { success: true };
    });
    const page = new Page(sendRequest);

    const locator = await page.findRef({ text: 'Submit', role: 'button' });
    await locator.click();

    expect(sendRequest).toHaveBeenLastCalledWith('ext.fliwright.action', {
      action: 'tap',
      ref: 'e1',
      alignment: 'center',
    });
  });

  it('findRef throws when no snapshot ref matches', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      snapshot: '',
      groupId: 'snapshot-1',
      refs: [],
      count: 0,
    });
    const page = new Page(sendRequest);

    await expect(page.findRef({ text: 'Missing' })).rejects.toThrow(
      'No ref found for query',
    );
  });

  it('select.standardDropdown delegates to selectOption', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await page.select.use('standardDropdown', {
      field: { key: 'employmentStatus' },
      value: 'FULL_TIME',
      timeoutMs: 1200,
    });

    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.action', {
      action: 'selectOption',
      selector: JSON.stringify({ match: { key: 'employmentStatus' } }),
      strict: 'true',
      visible: 'hitTestable',
      value: 'FULL_TIME',
      timeout: '1200',
    });
  });

  it('select.searchablePicker opens, searches, and clicks the option', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await page.select.use('searchablePicker', {
      open: { semantics: { identifier: 'kyc.personalInfo.resAddrCountry.select' } },
      search: { match: { key: 'kyc.countrySelect.searchField', type: 'EditableText' } },
      searchText: 'Hong Kong',
      value: 'HK',
      optionSemanticsId: 'kyc.personalInfo.resAddrCountry.option.${value}',
      timeoutMs: 1500,
    });

    const actionCalls = sendRequest.mock.calls.filter((call) => call[0] === 'ext.fliwright.action');
    expect(actionCalls).toHaveLength(3);
    expect(actionCalls[0][1]).toMatchObject({
      action: 'tap',
      selector: JSON.stringify({ match: { semanticIdentifier: 'kyc.personalInfo.resAddrCountry.select' } }),
    });
    expect(actionCalls[0][1]).not.toHaveProperty('waitForAnimations');
    expect(actionCalls[1][1]).toMatchObject({
      action: 'fill',
      text: 'Hong Kong',
      replaceAll: 'true',
    });
    expect(JSON.parse((actionCalls[1][1] as Record<string, string>).selector)).toEqual({
      match: { key: 'kyc.countrySelect.searchField', type: 'EditableText' },
    });
    expect(actionCalls[2][1]).toMatchObject({
      action: 'tap',
      selector: JSON.stringify({ match: { semanticIdentifier: 'kyc.personalInfo.resAddrCountry.option.HK' } }),
    });
    expect(actionCalls[2][1]).not.toHaveProperty('waitForAnimations');
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.settle', {
      timeout: '500',
      stableFrames: '2',
    });
  });

  it('select recipes only wait for animations when explicitly requested', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    await page.select.use('bottomSheetOption', {
      open: { key: 'employmentStatus' },
      value: 'FULL_TIME',
      optionSemanticsId: 'kyc.personalInfo.employmentStatus.option.${value}',
      clickWaitForAnimations: true,
      settleTimeoutMs: 250,
      timeoutMs: 800,
    });

    const actionCalls = sendRequest.mock.calls.filter((call) => call[0] === 'ext.fliwright.action');
    expect(actionCalls[0][1]).toMatchObject({
      action: 'tap',
      waitForAnimations: 'true',
      settleTimeout: '250',
    });
    expect(actionCalls[1][1]).toMatchObject({
      action: 'tap',
      waitForAnimations: 'true',
      settleTimeout: '250',
    });
  });

  it('allows registering project-specific select recipes', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ success: true });
    const page = new Page(sendRequest);

    page.select.register('project.quickSelect', async ({ page: recipePage }, options) => {
      await recipePage.locator(options.open!).click();
      await recipePage.locator({ text: `Value ${options.value}` }).click();
    });

    await page.select.use('project.quickSelect', {
      open: { key: 'customSelect' },
      value: 'A',
    });

    expect(sendRequest).toHaveBeenNthCalledWith(1, 'ext.fliwright.action', expect.objectContaining({
      action: 'tap',
      selector: JSON.stringify({ match: { key: 'customSelect' } }),
    }));
    expect(sendRequest).toHaveBeenNthCalledWith(2, 'ext.fliwright.action', expect.objectContaining({
      action: 'tap',
      selector: JSON.stringify({ match: { text: 'Value A' } }),
    }));
  });
});
