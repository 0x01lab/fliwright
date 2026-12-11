import { chromium, type BrowserContextOptions, type LaunchOptions, type Locator, type Page } from 'playwright-core';
import type { ParityCallContext, ParityJson, ParityOpenDiagnostics, ParityReadiness, TargetAdapter } from '@fliwright/core';
import { watchNavigation } from './NavigationDiagnostics.js';
import { launchManagedChrome, stopManagedChrome, validateManagedChrome, type ManagedChromeOptions, type ManagedChromeProcess } from './ManagedChrome.js';
import { readSavedWalletTarget } from './WalletProfile.js';
import { installMockWallet, validateMockWallet, type PlaywrightMockWallet } from './MockWallet.js';

export type { ManagedChromeOptions } from './ManagedChrome.js';
export { setupWalletProfile, walletProfile, type WalletProfileSetupOptions } from './WalletProfile.js';
export type { PlaywrightMockWallet } from './MockWallet.js';

type Action = {
  validate(args: ParityJson): boolean;
  run(page: Page, args: ParityJson, context: ParityCallContext & { timeout: number }): Promise<void>;
};

type Observation = {
  kind: 'text' | 'value' | 'enabled';
  locator(page: Page): Locator;
};

export interface PlaywrightTargetOptions {
  url: string;
  build: string;
  launch?: LaunchOptions;
  context?: Pick<BrowserContextOptions, 'viewport' | 'locale' | 'timezoneId' | 'colorScheme'>;
  cdp?: PlaywrightCdpOptions;
  /** Resolve the public identity for a simulated EVM wallet at the start of each attempt. */
  mockWallet?(context: ParityCallContext): PlaywrightMockWallet | Promise<PlaywrightMockWallet>;
  /** Read the business data available through the rendered browser page. */
  readiness(page: Page, context: ParityCallContext & { timeout: number }): Promise<ParityReadiness>;
  actions: Readonly<Record<string, Action>>;
  observations: Readonly<Record<string, Observation>>;
}

export type PlaywrightCdpOptions = {
  allowedPopupOrigins?: readonly string[];
} & (
  | { endpointURL: string; launch?: never }
  | { endpointURL?: never; launch: ManagedChromeOptions }
);

function remaining(context: ParityCallContext): number {
  context.signal.throwIfAborted();
  const timeout = context.deadlineMs - Date.now();
  if (timeout < 1) throw new Error('Playwright step deadline expired');
  return timeout;
}

function launchOptions(options?: LaunchOptions): LaunchOptions {
  const channel = process.env.FLIWRIGHT_PLAYWRIGHT_CHANNEL === 'chrome' ? 'chrome' : undefined;
  return { ...options, channel: options?.channel ?? channel };
}

function validateCdpEndpoint(endpointURL: string): string {
  const endpoint = new URL(endpointURL);
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error('CDP endpoint must be an HTTP(S) or WebSocket URL without credentials');
  }
  return endpointURL;
}

function validatePopupOrigins(origins: readonly string[] = []): ReadonlySet<string> {
  return new Set(origins.map(origin => {
    const parsed = new URL(origin);
    if (!['http:', 'https:', 'chrome-extension:'].includes(parsed.protocol)
      || parsed.username || parsed.password || parsed.search || parsed.hash
      || (parsed.pathname !== '' && parsed.pathname !== '/')
      || parsed.protocol === 'chrome-extension:' && (!parsed.hostname || parsed.port)) {
      throw new Error(`Invalid allowed popup origin: ${origin}`);
    }
    return parsed.protocol === 'chrome-extension:' ? `${parsed.protocol}//${parsed.hostname}` : parsed.origin;
  }));
}

function urlOrigin(value: string): string | undefined {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'chrome-extension:') return `${parsed.protocol}//${parsed.hostname}`;
    return parsed.origin === 'null' ? undefined : parsed.origin;
  }
  catch { return undefined; }
}

async function closePages(pages: ReadonlySet<Page>): Promise<void> {
  await Promise.all([...pages].map(page => page.close()));
}

async function restrictMainFrameNavigation(
  page: Page, allowedOrigins: ReadonlySet<string>, onViolation?: () => void, allowAboutBlank = false,
): Promise<void> {
  page.on('framenavigated', frame => {
    const isAllowed = allowedOrigins.has(urlOrigin(frame.url()) ?? '') || allowAboutBlank && frame.url() === 'about:blank';
    if (frame === page.mainFrame() && !isAllowed) {
      onViolation?.();
      void page.close().catch(() => {});
    }
  });
  await page.route('**/*', async route => {
    const request = route.request();
    if (request.isNavigationRequest()) {
      const frame = (() => { try { return request.frame(); } catch { return undefined; } })();
      const isAllowed = allowedOrigins.has(urlOrigin(request.url()) ?? '') || allowAboutBlank && request.url() === 'about:blank';
      if (frame === page.mainFrame() && !isAllowed) {
        onViolation?.();
        await route.abort();
        await page.close().catch(() => {});
        return;
      }
    }
    await route.continue();
  });
}

/** Verify the configured Chromium runtime or CDP browser without navigating. */
export async function probePlaywrightBrowser(): Promise<{ channel: string; version: string }> {
  const cdpEndpointURL = process.env.FLIWRIGHT_CHROME_CDP_ENDPOINT;
  const executablePath = process.env.FLIWRIGHT_CHROME_EXECUTABLE;
  const userDataDir = process.env.FLIWRIGHT_CHROME_USER_DATA_DIR;
  if (!cdpEndpointURL && Boolean(executablePath) !== Boolean(userDataDir)) {
    throw new Error('Managed Chrome doctor configuration requires both FLIWRIGHT_CHROME_EXECUTABLE and FLIWRIGHT_CHROME_USER_DATA_DIR');
  }
  let managedOptions: ManagedChromeOptions | undefined;
  if (!cdpEndpointURL) {
    managedOptions = executablePath && userDataDir ? { executablePath, userDataDir } : readSavedWalletTarget()?.cdp.launch;
  }
  if (cdpEndpointURL || managedOptions) {
    const call: ParityCallContext = {
      role: 'reference', attemptId: 'doctor', deadlineMs: Date.now() + 10_000, signal: new AbortController().signal,
    };
    const managed = managedOptions ? await launchManagedChrome(managedOptions, call) : undefined;
    const endpointURL = managed?.endpointURL ?? validateCdpEndpoint(cdpEndpointURL!);
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      browser = await chromium.connectOverCDP(endpointURL, { timeout: remaining(call) });
      if (!browser.contexts().length) throw new Error('CDP Chrome has no default browser context');
      return { channel: managed ? 'Managed Chrome via CDP' : 'Chrome via CDP', version: browser.version() };
    } finally {
      try { await browser?.close(); }
      finally { if (managed) await stopManagedChrome(managed.process); }
    }
  }

  const options = launchOptions();
  const browser = await chromium.launch({ ...options, timeout: 5_000 });
  try {
    return { channel: options.channel ?? 'Chromium Headless Shell', version: browser.version() };
  } finally {
    await browser.close();
  }
}

export function createPlaywrightTarget(options: PlaywrightTargetOptions): TargetAdapter {
  const url = new URL(options.url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Playwright target requires an HTTP(S) URL without credentials');
  }
  if (typeof options.readiness !== 'function') throw new Error('Playwright target requires a readiness predicate');
  if (options.mockWallet && options.cdp) throw new Error('Playwright mock wallet requires an isolated browser without CDP.');
  if (options.cdp && (options.context || options.launch)) {
    throw new Error('CDP targets use the connected browser launch and context settings');
  }
  const hasCdpEndpoint = Boolean(options.cdp?.endpointURL);
  const hasManagedLaunch = Boolean(options.cdp?.launch);
  if (options.cdp && hasCdpEndpoint === hasManagedLaunch) {
    throw new Error('CDP target requires exactly one of endpointURL or launch');
  }
  const cdpEndpointURL = hasCdpEndpoint ? validateCdpEndpoint(options.cdp!.endpointURL!) : undefined;
  if (options.cdp?.launch) validateManagedChrome(options.cdp.launch);
  const allowedPopupOrigins = validatePopupOrigins(options.cdp?.allowedPopupOrigins);
  return {
    contractVersion: 1,
    kind: 'playwright',
    actions: Object.fromEntries(Object.entries(options.actions).map(([id, action]) => [id, action.validate])),
    observations: new Set(Object.keys(options.observations)),
    async open(call) {
      const startedAt = Date.now();
      let stage: ParityOpenDiagnostics['stage'] = 'browser-launch';
      let navigation: ReturnType<typeof watchNavigation> | undefined;
      let failedAt: number | undefined;
      let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
      let managedChrome: ManagedChromeProcess | undefined;
      const ownedPages = new Set<Page>();
      const popupSetup = new Set<Promise<void>>();
      call.setDiagnosticsReader?.(() => ({
        stage,
        elapsedMs: (failedAt ?? Date.now()) - startedAt,
        ...(navigation && { waitUntil: 'DOMContentLoaded', ...navigation.read(failedAt) }),
      }));
      try {
        const mockWallet = options.mockWallet && validateMockWallet(await options.mockWallet(call));
        call.signal.throwIfAborted();
        let endpointURL = cdpEndpointURL;
        if (options.cdp?.launch) {
          stage = 'browser-launch';
          managedChrome = await launchManagedChrome(options.cdp.launch, call);
          endpointURL = managedChrome.endpointURL;
        }
        if (endpointURL) {
          stage = 'browser-connect';
          browser = await chromium.connectOverCDP(endpointURL, { timeout: remaining(call) });
        } else {
          browser = await chromium.launch({ ...launchOptions(options.launch), timeout: remaining(call) });
        }
        stage = 'browser-context';
        const context = endpointURL ? browser.contexts()[0] : await browser.newContext(options.context);
        if (!context) throw new Error('CDP browser has no default browser context');
        const preexistingPages = new Set(endpointURL ? context.pages() : []);
        const page = await context.newPage();
        ownedPages.add(page);
        if (mockWallet) await installMockWallet(page, url.origin, mockWallet);
        let navigationError: Error | undefined;
        context.on('page', popup => {
          if (!endpointURL) {
            void popup.close().catch(() => {});
            return;
          }
          if (preexistingPages.has(popup)) return;
          const popupOrigin = urlOrigin(popup.url());
          const setup = popup.opener().then(async opener => {
            if (opener !== page && opener !== null) return;
            const isWalletPopup = popupOrigin && allowedPopupOrigins.has(popupOrigin);
            const isPendingTargetPopup = opener === page && popup.url() === 'about:blank';
            if (isWalletPopup || isPendingTargetPopup) {
              ownedPages.add(popup);
              await restrictMainFrameNavigation(popup, allowedPopupOrigins, undefined, Boolean(isPendingTargetPopup))
                .catch(async error => {
                  await popup.close().catch(() => {});
                  throw error;
                });
            } else {
              void popup.close().catch(() => {});
            }
          });
          popupSetup.add(setup);
          void setup.finally(() => popupSetup.delete(setup)).catch(() => {});
        });
        if (endpointURL) {
          await restrictMainFrameNavigation(page, new Set([url.origin]), () => {
            navigationError = new Error('Playwright target navigated outside its configured origin');
          });
        } else {
          page.on('framenavigated', frame => {
            if (frame === page.mainFrame() && urlOrigin(frame.url()) !== url.origin) {
              navigationError = new Error('Playwright target navigated outside its configured origin');
              void page.close().catch(() => {});
            }
          });
          await context.route('**/*', async route => {
            const request = route.request();
            if (request.isNavigationRequest() && new URL(request.url()).origin !== url.origin) {
              const frame = (() => { try { return request.frame(); } catch { return undefined; } })();
              if (!frame || frame === page.mainFrame()) {
                await route.abort();
                return;
              }
            }
            await route.continue();
          });
        }
        stage = 'navigation';
        navigation = watchNavigation(page);
        const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: remaining(call) });
        navigation.dispose();
        if (navigationError) throw navigationError;
        if (!response?.ok()) throw new Error(`Browser navigation failed with HTTP ${response?.status() ?? 'unknown'}`);
        call.signal.throwIfAborted();

        const etag = response.headers()['etag'];
        return {
          build: etag ? `${options.build} (ETag ${etag})` : options.build,
          runtime: `Chromium ${browser.version()}`,
          capabilities: new Set(['text', 'value', 'enabled', 'screenshot', 'readiness']),
          readReadiness(step) {
            if (navigationError) throw navigationError;
            return options.readiness(page, { ...step, timeout: remaining(step) });
          },
          async perform(id, args, step) {
            if (navigationError) throw navigationError;
            if (!Object.hasOwn(options.actions, id)) throw new Error(`Unknown Playwright action ${id}`);
            await options.actions[id].run(page, args, { ...step, timeout: remaining(step) });
            if (navigationError) throw navigationError;
          },
          async observe(id, step) {
            if (navigationError) throw navigationError;
            if (!Object.hasOwn(options.observations, id)) throw new Error(`Unknown Playwright observation ${id}`);
            const observation = options.observations[id];
            const locator = observation.locator(page);
            await locator.waitFor({ state: 'visible', timeout: remaining(step) });
            const settings = { timeout: remaining(step) };
            const raw = observation.kind === 'value' ? await locator.inputValue(settings)
              : observation.kind === 'enabled' ? await locator.isEnabled(settings) : await locator.innerText(settings);
            return { raw, source: page.url(), locator: locator.toString(), observedAt: Date.now() };
          },
          screenshot: step => page.screenshot({ timeout: remaining(step), animations: 'disabled' }),
          async close() {
            try {
              await Promise.all([...popupSetup]);
              await closePages(ownedPages);
            } finally {
              try { await browser!.close(); }
              finally { if (managedChrome) await stopManagedChrome(managedChrome.process); }
            }
          },
        };
      } catch (error) {
        failedAt = Date.now();
        navigation?.dispose();
        await Promise.all([...popupSetup].map(setup => setup.catch(() => {})));
        await Promise.all([...ownedPages].map(page => page.close().catch(() => {})));
        try { await browser?.close().catch(() => {}); }
        finally { if (managedChrome) await stopManagedChrome(managedChrome.process); }
        throw error;
      }
    },
  };
}

export type { Locator as PlaywrightLocator, Page as PlaywrightPage } from 'playwright-core';
