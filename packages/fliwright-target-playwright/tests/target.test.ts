import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileParityCase, defineSupportSettings, readSupportSettings, runParity, saveSupportSettings, type TargetAdapter } from '@fliwright/core';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPlaywrightTarget } from '../src/index.js';

const channel = process.env.FLIWRIGHT_PLAYWRIGHT_CHANNEL === 'chrome' ? 'chrome' as const : undefined;
const server = createServer((request, response) => {
  const path = new URL(request.url!, 'http://localhost').pathname;
  if (path === '/slow.js') {
    response.writeHead(200, { 'Content-Type': 'application/javascript' });
    response.write('/* still downloading');
    return;
  }
  if (path === '/unavailable.js') {
    response.writeHead(503).end();
    return;
  }
  if (path === '/diagnostics') {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<script async src="/unavailable.js"></script><script defer src="/slow.js?token=redact-me"></script>');
    return;
  }
  if (path === '/wallet') {
    response.setHeader('Content-Type', 'text/html');
    response.end(`<output>Loading</output><script>
      (async () => {
        const injected = new Promise(resolve => {
          window.addEventListener('eip6963:announceProvider', event => resolve(event.detail.provider), { once: true });
          window.dispatchEvent(new Event('eip6963:requestProvider'));
        });
        const provider = await Promise.race([injected, new Promise(resolve => setTimeout(resolve, 500, null))]);
        if (!provider || provider !== window.ethereum) throw new Error('Wallet missing at page startup');
        const accounts = await provider.request({ method: 'eth_requestAccounts' });
        const chainId = await provider.request({ method: 'eth_chainId' });
        const signing = await provider.request({ method: 'eth_signTypedData_v4' }).catch(error => error.code);
        document.querySelector('output').textContent = JSON.stringify({ accounts, chainId, signing });
      })().catch(error => { document.querySelector('output').textContent = error.message; });
    </script>`);
    return;
  }
  response.setHeader('Content-Type', 'text/html');
  response.end('<label>Price <input></label><output aria-busy=true>Loading</output><p>Duplicate</p><p>Duplicate</p>');
});
let url: string;
beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test server address');
  url = `http://127.0.0.1:${address.port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

it.skipIf(!channel && !process.env.FLIWRIGHT_TEST_CHROMIUM)('keeps browser navigation evidence in the report when the runner deadline wins', async () => {
  const reference = createPlaywrightTarget({
    url: url + '/diagnostics', build: 'test', launch: { channel },
    actions: {}, observations: { value: { kind: 'text', locator: page => page.locator('body') } },
    async readiness() { return { ready: true, source: 'test' }; },
  });
  const candidate: TargetAdapter = {
    ...reference, kind: 'fake',
    async open() {
      return {
        build: 'test', capabilities: new Set(),
        async readReadiness() { return { ready: true, source: 'test' }; },
        async perform() {},
        async observe() { return { raw: '', source: 'test', observedAt: 0 }; },
        async close() {},
      };
    },
  };
  const plan = compileParityCase({
    id: 'loading', version: '1', openTimeoutMs: 6_000,
    steps: [{ kind: 'checkpoint', id: 'result', fields: [{ id: 'value', observation: 'value', dependsOn: [], rule: { kind: 'exact' } }] }],
  }, { reference, candidate }, {
    id: 'guest', version: '1', flutterScenario: 'guest',
    async readInput() { return { source: 'test', revision: '1', values: {} }; },
  });
  const report = await runParity(plan, { attemptId: 'navigation-evidence' });
  expect(report.targets.reference?.issue).toMatchObject({
    phase: 'open', status: 'ERROR',
    openDiagnostics: {
      stage: 'navigation', waitUntil: 'DOMContentLoaded', documentStatus: 200,
      requests: expect.arrayContaining([
        expect.objectContaining({ url: url + '/slow.js', status: 'pending', resourceType: 'script' }),
        expect.objectContaining({ url: url + '/unavailable.js', status: 'http-error', resourceType: 'script', httpStatus: 503 }),
      ]),
    },
  });
  expect(JSON.stringify(report)).not.toContain('redact-me');
  expect(report.readiness).toContainEqual(expect.objectContaining({ role: 'candidate', status: 'READY' }));
}, 12_000);

it.skipIf(!channel && !process.env.FLIWRIGHT_TEST_CHROMIUM)('reads strict browser observations and releases its context', async () => {
  const context = () => ({
    role: 'reference' as const, attemptId: 'chromium', deadlineMs: Date.now() + 7_000, signal: new AbortController().signal,
  });
  const target = createPlaywrightTarget({
    url, build: 'test', launch: { channel },
    async readiness(page, { timeout }) {
      const status = await page.locator('output').innerText({ timeout });
      return { ready: status === 'Ready', source: page.url(), evidence: { status } };
    },
    actions: {
      fill: {
        validate: value => typeof value === 'string',
        run: (page, value, { timeout }) => page.getByRole('textbox', { name: 'Price' }).fill(String(value), { timeout }),
      },
    },
    observations: {
      price: { kind: 'value', locator: page => page.getByRole('textbox', { name: 'Price' }) },
      duplicate: { kind: 'text', locator: page => page.getByText('Duplicate', { exact: true }) },
      missing: { kind: 'text', locator: page => page.getByText('Missing', { exact: true }) },
    },
  });
  const session = await target.open(context());
  try {
    await expect(session.readReadiness(context())).resolves.toMatchObject({ ready: false, evidence: { status: 'Loading' } });
    await session.perform('fill', '3000', context());
    expect((await session.observe('price', context())).raw).toBe('3000');
    await expect(session.observe('duplicate', context())).rejects.toThrow(/strict mode/);
    await expect(session.observe('missing', { ...context(), deadlineMs: Date.now() + 200 })).rejects.toThrow(/Timeout/);
  } finally {
    await session.close(context());
  }
  await expect(session.observe('price', context())).rejects.toThrow();
});

it('rejects non-HTTP navigation before opening Chromium', () => {
  expect(() => createPlaywrightTarget({ url: 'file:///tmp/page.html', build: 'test', actions: {}, observations: {},
    async readiness() { return { ready: true, source: 'test' }; } }))
    .toThrow(/HTTP/);
  expect(chromium.name()).toBe('chromium');
});

it('keeps simulated wallets separate from real Chrome wallet profiles', () => {
  expect(() => createPlaywrightTarget({
    url, build: 'test', cdp: { endpointURL: 'http://127.0.0.1:9222' },
    mockWallet: () => ({ address: '0x' + 'a'.repeat(40), chainId: 1 }),
    async readiness() { return { ready: true, source: 'test' }; }, actions: {}, observations: {},
  })).toThrow(/mock wallet.*CDP/i);
});

it.skipIf(!channel && !process.env.FLIWRIGHT_TEST_CHROMIUM)('uses shared Support Settings for browser wallet discovery on each attempt', async () => {
  const projectRoot = await mkdtemp(join(tmpdir(), 'wallet-support-'));
  const project = { projectRoot, env: { FLIWRIGHT_RUNTIME_ROOT: join(projectRoot, 'runtime') } };
  const settings = defineSupportSettings({ id: 'test-wallet', title: 'Test Wallet', fields: {
    address: { type: 'string', label: 'Address', required: true, env: 'TEST_WALLET_ADDRESS' },
    privateKey: { type: 'string', label: 'Private key', required: true },
  } });
  const firstAddress = '0x' + 'a'.repeat(40);
  const secondAddress = '0x' + 'b'.repeat(40);
  const target = createPlaywrightTarget({
    url: url + '/wallet', build: 'test', launch: { channel },
    async mockWallet() {
      return { ...await readSupportSettings(settings, project), chainId: 421614 };
    },
    async readiness() { return { ready: true, source: 'test' }; },
    actions: {}, observations: { wallet: { kind: 'text', locator: page => page.locator('output') } },
  });
  const context = (attemptId: string) => ({
    role: 'reference' as const, attemptId, deadlineMs: Date.now() + 7_000, signal: new AbortController().signal,
  });
  try {
    await expect(target.open(context('unconfigured'))).rejects.toThrow(/Missing required support setting "address"/);
    await saveSupportSettings(settings, { revision: null, changes: {
      address: firstAddress, privateKey: 'fixture-only',
    } }, project);
    for (const [attemptId, address] of [['saved', firstAddress], ['override', secondAddress]]) {
      if (attemptId === 'override') Object.assign(project.env, { TEST_WALLET_ADDRESS: secondAddress });
      const session = await target.open(context(attemptId));
      try {
        const wallet = await session.observe('wallet', context(attemptId));
        expect(wallet.raw).toBe(JSON.stringify({ accounts: [address], chainId: '0x66eee', signing: 4200 }));
      } finally {
        await session.close(context(attemptId));
      }
    }
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
}, 20_000);
