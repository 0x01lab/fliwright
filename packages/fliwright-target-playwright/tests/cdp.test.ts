import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

const { connectOverCDP, launch, spawnChrome } = vi.hoisted(() => ({
  connectOverCDP: vi.fn(),
  launch: vi.fn(),
  spawnChrome: vi.fn(),
}));

vi.mock('playwright-core', () => ({
  chromium: { connectOverCDP, launch },
}));
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: spawnChrome,
}));

import { createPlaywrightTarget, probePlaywrightBrowser } from '../src/index.js';

function createPage(initialUrl = 'about:blank') {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  let currentUrl = initialUrl;
  let opener: ReturnType<typeof createPage> | null = null;
  let routeHandler: ((route: FakeRoute) => Promise<void>) | undefined;
  let page: ReturnType<typeof createPage>;
  const frame = { url: () => currentUrl, page: () => page };
  page = {
    close: vi.fn(async () => {}),
    goto: vi.fn(async (url: string) => {
      currentUrl = url;
      return { ok: () => true, headers: () => ({ etag: undefined }) };
    }),
    on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    }),
    off: vi.fn(),
    url: () => currentUrl,
    mainFrame: () => frame,
    opener: async () => opener,
    route: vi.fn(async (_pattern: string, handler: (route: FakeRoute) => Promise<void>) => { routeHandler = handler; }),
    runRoute(route: FakeRoute) {
      if (!routeHandler) throw new Error('Missing page route handler');
      return routeHandler(route);
    },
    locator: vi.fn(),
    screenshot: vi.fn(async () => new Uint8Array()),
    emit(event: string, ...args: unknown[]) {
      for (const listener of listeners.get(event) ?? []) listener(...args);
    },
    setOpener(value: ReturnType<typeof createPage> | null) { opener = value; },
    setUrl(value: string) { currentUrl = value; },
  };
  return page;
}

type FakeRoute = {
  request(): { isNavigationRequest(): boolean; url(): string; frame(): unknown };
  continue(): Promise<void>;
  abort(): Promise<void>;
};

function createBrowserContext(initialPages: ReturnType<typeof createPage>[] = []) {
  const openedPages = [...initialPages];
  const listeners = new Map<string, ((page: ReturnType<typeof createPage>) => void)[]>();
  let routeHandler: ((route: FakeRoute) => Promise<void>) | undefined;
  return {
    openedPages,
    pages: () => openedPages,
    newPage: vi.fn(async () => {
      const page = createPage();
      openedPages.push(page);
      return page;
    }),
    route: vi.fn(async (_pattern: string, handler: (route: FakeRoute) => Promise<void>) => { routeHandler = handler; }),
    on: vi.fn((event: string, listener: (page: ReturnType<typeof createPage>) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    }),
    emitPage(page: ReturnType<typeof createPage>) {
      openedPages.push(page);
      for (const listener of listeners.get('page') ?? []) listener(page);
    },
    runRoute(route: FakeRoute) {
      if (!routeHandler) throw new Error('Missing route handler');
      return routeHandler(route);
    },
  };
}

function callContext() {
  return {
    role: 'reference' as const,
    attemptId: 'cdp-attach',
    deadlineMs: Date.now() + 5_000,
    signal: new AbortController().signal,
  };
}

function target(options: { endpointURL: string; allowedPopupOrigins?: readonly string[] }) {
  return createPlaywrightTarget({
    url: 'https://dapp.example/trade',
    build: 'test',
    cdp: options,
    async readiness() { return { ready: true, source: 'test' }; },
    actions: {},
    observations: {},
  });
}

describe('CDP-backed Playwright target', () => {
  beforeEach(() => {
    connectOverCDP.mockReset();
    launch.mockReset();
    spawnChrome.mockReset();
  });

  it('uses the connected browser context and only closes pages owned by the attempt', async () => {
    const context = createBrowserContext();
    const browser = {
      contexts: () => [context],
      version: () => 'test-chromium',
      close: vi.fn(async () => {}),
    };
    connectOverCDP.mockResolvedValue(browser);

    const session = await target({ endpointURL: 'http://127.0.0.1:9222' }).open(callContext());
    const page = context.openedPages[0];

    expect(connectOverCDP).toHaveBeenCalledWith('http://127.0.0.1:9222', { timeout: expect.any(Number) });
    expect(launch).not.toHaveBeenCalled();
    expect(context.newPage).toHaveBeenCalledOnce();
    expect(session.runtime).toBe('Chromium test-chromium');

    await session.close(callContext());

    expect(page.close).toHaveBeenCalledOnce();
    expect(browser.close).toHaveBeenCalledOnce();
  });

  it('starts and stops a managed Chrome process with a loopback CDP endpoint', async () => {
    const context = createBrowserContext();
    const browser = {
      contexts: () => [context],
      version: () => 'managed-chrome',
      close: vi.fn(async () => {}),
    };
    const chromeProcess = Object.assign(new EventEmitter(), {
      pid: 123,
      stderr: new PassThrough(),
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      kill: vi.fn(function (this: EventEmitter & { signalCode: NodeJS.Signals | null }, signal: NodeJS.Signals) {
        this.signalCode = signal;
        this.emit('close', null, signal);
        return true;
      }),
    });
    const endpoint = 'ws://127.0.0.1:43125/devtools/browser/ab12';
    spawnChrome.mockImplementation(() => {
      queueMicrotask(() => chromeProcess.stderr.write(`\nDevTools listening on ${endpoint}\n`));
      return chromeProcess;
    });
    connectOverCDP.mockResolvedValue(browser);

    const session = await createPlaywrightTarget({
      url: 'https://dapp.example/trade', build: 'test',
      cdp: { launch: { executablePath: '/usr/bin/google-chrome', userDataDir: '/tmp/fliwright-wallet-profile' } },
      async readiness() { return { ready: true, source: 'test' }; }, actions: {}, observations: {},
    }).open(callContext());

    expect(spawnChrome).toHaveBeenCalledWith('/usr/bin/google-chrome', expect.arrayContaining([
      '--user-data-dir=/tmp/fliwright-wallet-profile',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
    ]), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    expect(connectOverCDP).toHaveBeenCalledWith(endpoint, { timeout: expect.any(Number) });

    await session.close(callContext());

    expect(browser.close).toHaveBeenCalledOnce();
    expect(chromeProcess.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('keeps configured wallet extension popups and closes other popups', async () => {
    const context = createBrowserContext();
    const browser = {
      contexts: () => [context],
      version: () => 'test-chromium',
      close: vi.fn(async () => {}),
    };
    connectOverCDP.mockResolvedValue(browser);

    const session = await target({
      endpointURL: 'http://127.0.0.1:9222',
      allowedPopupOrigins: ['chrome-extension://wallet-extension-id'],
    }).open(callContext());
    const appPage = context.openedPages[0];
    const walletPopup = createPage('chrome-extension://wallet-extension-id/popup.html');
    const otherExtensionPopup = createPage('chrome-extension://other-wallet-id/popup.html');
    const pendingWalletPopup = createPage('about:blank');
    const unexpectedPopup = createPage('https://untrusted.example/');
    const unrelatedPopup = createPage('https://untrusted.example/other-tab');
    pendingWalletPopup.setOpener(appPage);
    unexpectedPopup.setOpener(appPage);
    context.emitPage(walletPopup);
    context.emitPage(otherExtensionPopup);
    context.emitPage(pendingWalletPopup);
    context.emitPage(unexpectedPopup);
    context.emitPage(unrelatedPopup);
    await Promise.resolve();
    pendingWalletPopup.setUrl('chrome-extension://wallet-extension-id/popup.html');
    pendingWalletPopup.emit('framenavigated', pendingWalletPopup.mainFrame());

    expect(walletPopup.close).not.toHaveBeenCalled();
    expect(walletPopup.route).toHaveBeenCalledOnce();
    expect(otherExtensionPopup.close).toHaveBeenCalledOnce();
    expect(pendingWalletPopup.close).not.toHaveBeenCalled();
    expect(pendingWalletPopup.route).toHaveBeenCalledOnce();
    expect(unexpectedPopup.close).toHaveBeenCalledOnce();
    expect(unrelatedPopup.close).toHaveBeenCalledOnce();

    await session.close(callContext());

    expect(walletPopup.close).toHaveBeenCalledOnce();
    expect(pendingWalletPopup.close).toHaveBeenCalledOnce();
    expect(unrelatedPopup.close).toHaveBeenCalledOnce();
  });

  it('leaves pre-existing browser tabs untouched while guarding the DApp page', async () => {
    const existingPage = createPage('https://other.example/');
    const context = createBrowserContext([existingPage]);
    connectOverCDP.mockResolvedValue({
      contexts: () => [context], version: () => 'test-chromium', close: vi.fn(async () => {}),
    });

    const session = await target({ endpointURL: 'http://127.0.0.1:9222' }).open(callContext());
    const appPage = context.openedPages[1];
    const makeRoute = (requestURL: string, requestPage: ReturnType<typeof createPage>) => {
      const route = {
        request: () => ({ isNavigationRequest: () => true, url: () => requestURL, frame: () => requestPage.mainFrame() }),
        continue: vi.fn(async () => {}),
        abort: vi.fn(async () => {}),
      };
      return route;
    };
    const dappNavigation = makeRoute('https://untrusted.example/', appPage);

    await appPage.runRoute(dappNavigation);

    expect(existingPage.route).not.toHaveBeenCalled();
    expect(dappNavigation.abort).toHaveBeenCalledOnce();

    await session.close(callContext());
    expect(existingPage.close).not.toHaveBeenCalled();
  });

  it('rejects an attached target when Chrome has no default context', async () => {
    connectOverCDP.mockResolvedValue({ contexts: () => [], close: vi.fn(async () => {}) });

    await expect(target({ endpointURL: 'http://127.0.0.1:9222' }).open(callContext()))
      .rejects.toThrow(/default browser context/);
  });

  it('records browser-connect diagnostics when Chrome cannot be reached', async () => {
    connectOverCDP.mockRejectedValue(new Error('connection refused'));
    let readDiagnostics: (() => { stage: string }) | undefined;

    await expect(target({ endpointURL: 'http://127.0.0.1:9222' }).open({
      ...callContext(),
      setDiagnosticsReader(read) { readDiagnostics = read; },
    })).rejects.toThrow(/connection refused/);

    expect(readDiagnostics?.().stage).toBe('browser-connect');
  });

  it('probes the configured CDP browser without launching another Chromium process', async () => {
    const originalEndpoint = process.env.FLIWRIGHT_CHROME_CDP_ENDPOINT;
    const originalExecutable = process.env.FLIWRIGHT_CHROME_EXECUTABLE;
    const originalProfile = process.env.FLIWRIGHT_CHROME_USER_DATA_DIR;
    process.env.FLIWRIGHT_CHROME_CDP_ENDPOINT = 'http://127.0.0.1:9222';
    delete process.env.FLIWRIGHT_CHROME_EXECUTABLE;
    delete process.env.FLIWRIGHT_CHROME_USER_DATA_DIR;
    const browser = {
      contexts: () => [createBrowserContext()],
      version: () => 'test-chromium',
      close: vi.fn(async () => {}),
    };
    connectOverCDP.mockResolvedValue(browser);

    try {
      await expect(probePlaywrightBrowser()).resolves.toEqual({ channel: 'Chrome via CDP', version: 'test-chromium' });
      expect(connectOverCDP).toHaveBeenCalledWith('http://127.0.0.1:9222', { timeout: 10_000 });
      expect(launch).not.toHaveBeenCalled();
      expect(browser.close).toHaveBeenCalledOnce();
    } finally {
      if (originalEndpoint === undefined) delete process.env.FLIWRIGHT_CHROME_CDP_ENDPOINT;
      else process.env.FLIWRIGHT_CHROME_CDP_ENDPOINT = originalEndpoint;
      if (originalExecutable === undefined) delete process.env.FLIWRIGHT_CHROME_EXECUTABLE;
      else process.env.FLIWRIGHT_CHROME_EXECUTABLE = originalExecutable;
      if (originalProfile === undefined) delete process.env.FLIWRIGHT_CHROME_USER_DATA_DIR;
      else process.env.FLIWRIGHT_CHROME_USER_DATA_DIR = originalProfile;
    }
  });

  it('rejects partial managed Chrome doctor configuration', async () => {
    const originalEndpoint = process.env.FLIWRIGHT_CHROME_CDP_ENDPOINT;
    const originalExecutable = process.env.FLIWRIGHT_CHROME_EXECUTABLE;
    const originalProfile = process.env.FLIWRIGHT_CHROME_USER_DATA_DIR;
    delete process.env.FLIWRIGHT_CHROME_CDP_ENDPOINT;
    process.env.FLIWRIGHT_CHROME_EXECUTABLE = '/usr/bin/google-chrome';
    delete process.env.FLIWRIGHT_CHROME_USER_DATA_DIR;

    try {
      await expect(probePlaywrightBrowser()).rejects.toThrow(/requires both FLIWRIGHT_CHROME_EXECUTABLE/);
      expect(launch).not.toHaveBeenCalled();
    } finally {
      if (originalEndpoint === undefined) delete process.env.FLIWRIGHT_CHROME_CDP_ENDPOINT;
      else process.env.FLIWRIGHT_CHROME_CDP_ENDPOINT = originalEndpoint;
      if (originalExecutable === undefined) delete process.env.FLIWRIGHT_CHROME_EXECUTABLE;
      else process.env.FLIWRIGHT_CHROME_EXECUTABLE = originalExecutable;
      if (originalProfile === undefined) delete process.env.FLIWRIGHT_CHROME_USER_DATA_DIR;
      else process.env.FLIWRIGHT_CHROME_USER_DATA_DIR = originalProfile;
    }
  });

  it('uses only an HTTP origin and an exact configured popup origin', () => {
    expect(() => createPlaywrightTarget({
      url: 'https://dapp.example', build: 'test',
      cdp: { endpointURL: 'file:///tmp/devtools' },
      async readiness() { return { ready: true, source: 'test' }; }, actions: {}, observations: {},
    })).toThrow(/CDP endpoint/);

    expect(() => target({
      endpointURL: 'http://127.0.0.1:9222',
      allowedPopupOrigins: ['chrome-extension://wallet-extension-id/popup.html'],
    })).toThrow(/allowed popup origin/);

    expect(() => createPlaywrightTarget({
      url: 'https://dapp.example', build: 'test',
      cdp: { launch: { executablePath: 'chrome', userDataDir: 'relative-profile' } },
      async readiness() { return { ready: true, source: 'test' }; }, actions: {}, observations: {},
    })).toThrow(/absolute path/);

    expect(() => createPlaywrightTarget({
      url: 'https://dapp.example', build: 'test',
      cdp: { launch: { executablePath: 'chrome', userDataDir: '/tmp/profile', args: ['--remote-debugging-port=9222'] } },
      async readiness() { return { ready: true, source: 'test' }; }, actions: {}, observations: {},
    })).toThrow(/cannot override/);

    expect(() => createPlaywrightTarget({
      url: 'https://dapp.example', build: 'test', launch: {},
      cdp: { launch: { executablePath: 'chrome', userDataDir: '/tmp/profile' } },
      async readiness() { return { ready: true, source: 'test' }; }, actions: {}, observations: {},
    })).toThrow(/launch and context settings/);

    expect(() => createPlaywrightTarget({
      url: 'https://dapp.example', build: 'test', cdp: {} as never,
      async readiness() { return { ready: true, source: 'test' }; }, actions: {}, observations: {},
    })).toThrow(/exactly one of endpointURL or launch/);
  });
});
