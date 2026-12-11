import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.restoreAllMocks());

it('ships the wallet wizard as a Playwright package binary', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  expect(manifest.bin).toEqual({ 'fliwright-playwright': 'dist/cli.js' });
  const { runPlaywrightCli } = await import('../src/cli.js');
  const print = vi.spyOn(console, 'log').mockImplementation(() => {});

  await expect(runPlaywrightCli(['setup-wallet', '--help'])).resolves.toBe(0);
  expect(print).toHaveBeenCalledWith(expect.stringContaining('fliwright-playwright setup-wallet [url]'));
  expect(print).toHaveBeenCalledWith(expect.stringContaining('--extension-id'));
});

it('reports a missing interactive terminal before opening Chrome', async () => {
  const { runPlaywrightCli } = await import('../src/cli.js');
  const print = vi.spyOn(console, 'error').mockImplementation(() => {});

  await expect(runPlaywrightCli(['setup-wallet', 'https://dapp.example'], new PassThrough())).resolves.toBe(3);
  expect(print).toHaveBeenCalledWith(expect.stringContaining('interactive terminal'));
});
