import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chromium } from 'playwright-core';
import { launchManagedChrome, stopManagedChrome } from '../src/ManagedChrome.js';
import { setupWalletProfile, walletProfile } from '../src/index.js';

vi.mock('playwright-core', () => ({ chromium: { connectOverCDP: vi.fn() } }));
vi.mock('../src/ManagedChrome.js', () => ({ launchManagedChrome: vi.fn(), stopManagedChrome: vi.fn() }));

const dapp = 'https://dapp.example/trade';
const walletId = 'a'.repeat(32);
let root: string;
let project: string;
let executable: string;

beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(join(tmpdir(), 'fliwright-wallet-profile-'));
  project = join(root, 'project');
  await mkdir(project);
  await writeFile(join(project, 'package.json'), '{}');
  executable = join(root, 'chrome');
  await writeFile(executable, '');
  await chmod(executable, 0o700);
  vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', join(root, 'runtime'));
  vi.mocked(launchManagedChrome).mockResolvedValue({ endpointURL: 'http://127.0.0.1:7421', process: {} as never });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function mockBrowser() {
  const dappTab = { url: () => dapp, goto: vi.fn(), evaluate: vi.fn().mockResolvedValue(true) };
  const storeTab = { goto: vi.fn() };
  const send = vi.fn();
  const browser = { once: vi.fn(), isConnected: () => true, close: vi.fn(),
    contexts: () => [{ pages: () => [dappTab], newPage: async () => storeTab }],
    newBrowserCDPSession: vi.fn().mockResolvedValue({ send }),
  };
  vi.mocked(chromium.connectOverCDP).mockResolvedValue(browser as never);
  return { dappTab, storeTab, browser, send };
}

it('guides installation, retries when the wallet is disconnected, and saves reusable local options', async () => {
  const { dappTab, storeTab, browser, send } = mockBrowser();
  dappTab.evaluate.mockResolvedValueOnce(false);
  const log = vi.fn();
  const prompt = vi.fn(async (message: string) => {
    if (message.startsWith('DApp URL')) return dapp;
    const { userDataDir } = vi.mocked(launchManagedChrome).mock.calls[0][0];
    const folder = join(userDataDir, 'Default', 'Extensions', walletId, '1.0');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'manifest.json'), JSON.stringify({ name: 'Example Wallet' }));
    return '';
  });

  expect(() => walletProfile(project)).toThrow(/fliwright-playwright setup-wallet/);
  const result = await setupWalletProfile({ cwd: project, extensionId: walletId, chromeExecutable: executable,
    log, prompt, signal: new AbortController().signal });

  expect(storeTab.goto).toHaveBeenCalledWith(`https://chromewebstore.google.com/detail/${walletId}`, expect.anything());
  expect(prompt).toHaveBeenCalledTimes(3);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('did not report a connected EVM account'));
  expect(send).toHaveBeenCalledWith('Browser.close');
  expect(browser.close).toHaveBeenCalledOnce();
  expect(stopManagedChrome).toHaveBeenCalledOnce();
  expect(JSON.parse(await readFile(result.configPath, 'utf8'))).toEqual({ version: 1, url: dapp, executablePath: executable, extensionId: walletId });
  expect(walletProfile(project)).toEqual({ url: dapp, cdp: {
    launch: vi.mocked(launchManagedChrome).mock.calls[0][0],
    allowedPopupOrigins: [`chrome-extension://${walletId}`],
  } });
  const other = join(root, 'other');
  await mkdir(other);
  expect(() => walletProfile(other)).toThrow(/Wallet profile is missing/);

  await setupWalletProfile({ cwd: project, log, prompt, signal: new AbortController().signal });
  expect(storeTab.goto).toHaveBeenCalledOnce();
  expect(dappTab.goto).toHaveBeenLastCalledWith(dapp, expect.anything());
  expect(prompt).toHaveBeenCalledTimes(4);
});

it('closes the owned Chrome on cancellation and leaves unverified options unsaved', async () => {
  const { browser } = mockBrowser();
  const controller = new AbortController();
  await expect(setupWalletProfile({ cwd: project, url: dapp, chromeExecutable: executable, log: vi.fn(),
    signal: controller.signal, async prompt() { controller.abort(); return ''; },
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(browser.close).toHaveBeenCalledOnce();
  expect(stopManagedChrome).toHaveBeenCalledOnce();
  expect(() => walletProfile(project)).toThrow(/Wallet profile is missing/);
});
