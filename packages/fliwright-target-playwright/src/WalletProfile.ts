import { createHash, randomUUID } from 'node:crypto';
import { constants, readFileSync, realpathSync } from 'node:fs';
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { resolveFliwrightPath, resolveFliwrightProjectRoot, resolveFliwrightRuntimeRoot } from '@fliwright/core';
import { chromium, type Page } from 'playwright-core';
import { launchManagedChrome, stopManagedChrome, type ManagedChromeOptions } from './ManagedChrome.js';

const extensionIdPattern = /^[a-p]{32}$/;
const webStore = 'https://chromewebstore.google.com';

interface WalletProfileRecord {
  version: 1;
  url: string;
  executablePath: string;
  extensionId: string;
}

export interface WalletProfileSetupOptions {
  cwd?: string;
  url?: string;
  extensionId?: string;
  chromeExecutable?: string;
  signal: AbortSignal;
  prompt(message: string, signal: AbortSignal): Promise<string>;
  log(message: string): void;
}

function profilePaths(cwd?: string) {
  const projectRoot = realpathSync(resolveFliwrightProjectRoot(cwd ?? process.env.FLIWRIGHT_PROJECT_ROOT));
  const key = createHash('sha256').update(projectRoot).digest('hex').slice(0, 16);
  const directory = join(resolveFliwrightRuntimeRoot({ projectRoot }), 'wallet', key);
  return { projectRoot, directory, configPath: join(directory, 'profile.json'), userDataDir: join(directory, 'chrome') };
}

function dappUrl(value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Enter an HTTP(S) DApp URL without embedded credentials.');
  }
  return url;
}

function readProfile(configPath: string, strict = true): WalletProfileRecord | undefined {
  let contents: string;
  try { contents = readFileSync(configPath, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const record = JSON.parse(contents) as Partial<WalletProfileRecord> | null;
    if (record?.version === 1 && typeof record.url === 'string' && typeof record.extensionId === 'string'
      && extensionIdPattern.test(record.extensionId) && typeof record.executablePath === 'string' && isAbsolute(record.executablePath)) {
      dappUrl(record.url);
      return record as WalletProfileRecord;
    }
  } catch { /* Report one recovery instruction for invalid profile metadata. */ }
  if (strict) throw new Error('Wallet profile settings are invalid. Run fliwright-playwright setup-wallet to save them again.');
  return undefined;
}

interface SavedWalletTarget {
  url: string;
  cdp: { launch: ManagedChromeOptions; allowedPopupOrigins: readonly string[] };
}

export function readSavedWalletTarget(cwd?: string): SavedWalletTarget | undefined {
  const { configPath, userDataDir } = profilePaths(cwd);
  const record = readProfile(configPath);
  if (!record) return undefined;
  return {
    url: record.url,
    cdp: {
      launch: { executablePath: record.executablePath, userDataDir },
      allowedPopupOrigins: [`chrome-extension://${record.extensionId}`],
    },
  };
}

/** Load this project's saved DApp URL and managed Chrome options for createPlaywrightTarget. */
export function walletProfile(cwd?: string): SavedWalletTarget {
  const saved = readSavedWalletTarget(cwd);
  if (!saved) throw new Error('Wallet profile is missing. Run fliwright-playwright setup-wallet from your test project.');
  return saved;
}

function chromeCandidates(): string[] {
  const macExecutable = 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (process.platform === 'darwin') return [join('/', macExecutable), join(homedir(), macExecutable)];
  if (process.platform === 'win32') {
    return [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']]
      .flatMap(root => root ? [join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []);
  }
  const binaryNames = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  return (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
    .flatMap(directory => binaryNames.map(name => join(directory, name)));
}

async function findChrome(override: string | undefined, saved: string | undefined, projectRoot: string): Promise<string> {
  if (override) {
    const executable = resolveFliwrightPath(override, projectRoot);
    await access(executable, constants.X_OK).catch(() => { throw new Error('Chrome executable is unavailable. Check --chrome-executable.'); });
    return executable;
  }
  const candidates = chromeCandidates();
  if (saved) candidates.unshift(saved);
  for (const executable of candidates) {
    if (await access(executable, constants.X_OK).then(() => true, () => false)) return executable;
  }
  throw new Error('Google Chrome was not found. Install it or pass --chrome-executable with its path.');
}

async function installedExtensions(userDataDir: string): Promise<{ id: string; name: string }[]> {
  const root = join(userDataDir, 'Default', 'Extensions');
  const ids = await readdir(root).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const extensions = [];
  for (const id of ids.filter(id => extensionIdPattern.test(id)).sort()) {
    for (const version of (await readdir(join(root, id))).sort().reverse()) {
      const manifest = await readFile(join(root, id, version, 'manifest.json'), 'utf8').catch(error => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
        throw error;
      });
      if (!manifest) continue;
      const name: unknown = JSON.parse(manifest)?.name;
      extensions.push({ id, name: typeof name === 'string' && !name.startsWith('__MSG_') ? name.replace(/[\x00-\x1f\x7f]/g, '') : id });
      break;
    }
  }
  return extensions;
}

async function hasConnectedWallet(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const { ethereum } = window as Window & { ethereum?: { request(input: { method: string }): Promise<unknown> } };
    if (!ethereum) return false;
    const timeout = new Promise<false>(resolve => setTimeout(resolve, 3_000, false));
    const connected = Promise.all([ethereum.request({ method: 'eth_accounts' }), ethereum.request({ method: 'eth_chainId' })])
      .then(([accounts, chain]) => Array.isArray(accounts) && typeof accounts[0] === 'string'
        && /^0x[\da-f]{40}$/i.test(accounts[0]) && typeof chain === 'string' && /^0x[\da-f]+$/i.test(chain), () => false);
    return Promise.race([connected, timeout]);
  });
}

/** Guide first-time wallet enrollment in an isolated Chrome profile. */
export async function setupWalletProfile(options: WalletProfileSetupOptions): Promise<{ configPath: string; extensionId: string }> {
  const paths = profilePaths(options.cwd);
  const saved = readProfile(paths.configPath, false);
  const url = dappUrl(options.url ?? saved?.url ?? (await options.prompt('DApp URL: ', options.signal)).trim());
  const requestedId = options.extensionId ?? saved?.extensionId;
  if (requestedId && !extensionIdPattern.test(requestedId)) throw new Error('Enter a valid 32-character Chrome extension ID.');
  const executablePath = await findChrome(options.chromeExecutable ?? process.env.FLIWRIGHT_CHROME_EXECUTABLE, saved?.executablePath, paths.projectRoot);
  await mkdir(paths.userDataDir, { recursive: true, mode: 0o700 });
  const installed = await installedExtensions(paths.userDataDir);
  options.log('Opening a dedicated Chrome window for this project.');
  const managed = await launchManagedChrome({ executablePath, userDataDir: paths.userDataDir }, {
    deadlineMs: Date.now() + 30_000, signal: options.signal,
  });
  const disconnected = new AbortController();
  const signal = AbortSignal.any([options.signal, disconnected.signal]);
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  let extensionId: string;
  try {
    signal.throwIfAborted();
    browser = await chromium.connectOverCDP(managed.endpointURL, { timeout: 10_000 });
    browser.once('disconnected', () => disconnected.abort(new Error('Chrome closed during setup. Run fliwright-playwright setup-wallet to continue.')));
    signal.throwIfAborted();
    const context = browser.contexts()[0];
    if (!context) throw new Error('Chrome did not open the wallet profile.');
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    if (!installed.some(extension => !requestedId || extension.id === requestedId)) {
      const store = await context.newPage();
      await store.goto(requestedId ? `${webStore}/detail/${requestedId}` : webStore, { waitUntil: 'commit', timeout: 20_000 });
    }
    options.log('Install or unlock your test wallet in Chrome. Select the test account and network, then connect it to the DApp.');
    while (true) {
      await options.prompt('Press Enter after the DApp shows your wallet as connected. ', signal);
      signal.throwIfAborted();
      const extensions = (await installedExtensions(paths.userDataDir)).filter(extension => !requestedId || extension.id === requestedId);
      if (!extensions.length) {
        options.log('The wallet extension is not installed in this Chrome profile yet.');
        continue;
      }
      const dapp = context.pages().find(tab => URL.canParse(tab.url()) && new URL(tab.url()).origin === url.origin);
      if (!dapp || !await hasConnectedWallet(dapp)) {
        options.log('The DApp did not report a connected EVM account and chain. Return to its tab, unlock the wallet and connect it.');
        continue;
      }
      if (extensions.length === 1) {
        extensionId = extensions[0].id;
        break;
      }
      extensions.forEach(({ id, name }, index) => options.log(`${index + 1}. ${name === id ? id : `${name} (${id})`}`));
      const selection = Number((await options.prompt('Select the wallet you connected (number): ', signal)).trim());
      if (Number.isInteger(selection) && selection >= 1 && selection <= extensions.length) {
        extensionId = extensions[selection - 1].id;
        break;
      }
      options.log('Choose a number from the wallet list.');
    }
    signal.throwIfAborted();
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    const connected = browser?.isConnected() === true;
    if (connected) {
      void browser!.newBrowserCDPSession().then(session => session.send('Browser.close')).catch(() => {});
    }
    try {
      await stopManagedChrome(managed.process, connected);
    } finally { await browser?.close(); }
  }

  options.signal.throwIfAborted();
  const record: WalletProfileRecord = { version: 1, url: url.href, executablePath, extensionId };
  const temporary = join(paths.directory, `profile-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(record, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, paths.configPath);
  } finally { await rm(temporary, { force: true }); }
  options.log('Wallet profile saved. Use ...walletProfile() in createPlaywrightTarget to reuse it.');
  return { configPath: paths.configPath, extensionId };
}
