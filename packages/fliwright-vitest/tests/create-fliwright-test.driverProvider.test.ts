import { describe, expect, vi } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFliwrightTest, extendFliwrightTest } from '../src/index.js';
import type { FliwrightFixtures } from '../src/index.js';
import type { Page } from '@fliwright/core';

function makeStubDriver() {
  return {
    page: {
      screenshot: async () => Buffer.from(''),
      snapshot: async () => ({}),
      locator: () => ({}),
    },
    healing: { getReports: () => [] },
    mock: {},
    sendRequest: async () => ({}),
    connect: async () => {},
    dispose: async () => {},
    listenToDiagnostics: async () => {},
    getDiagnostics: () => [],
  } as any;
}

describe('createFliwrightTest driverProvider', () => {
  const provider = vi.fn(async () => makeStubDriver());
  const test = createFliwrightTest(
    {
      vmServiceUrl: 'ws://placeholder/ws',
      requireAssertions: false,
      mode: 'script',
      runsRoot: mkdtempSync(join(tmpdir(), 'fliwright-vitest-driver-')),
    },
    { driverProvider: provider },
  );

  test('uses the injected provider for page-backed fixtures', async ({ page }) => {
    expect(page).toBeDefined();
    expect(provider).toHaveBeenCalledOnce();
  });
});

describe('Flutter screenshot evidence budget', () => {
  const screenshots = (screenshotTimeoutMs?: number) => createFliwrightTest({
    vmServiceUrl: 'ws://placeholder/ws',
    runsRoot: mkdtempSync(join(tmpdir(), 'fliwright-vitest-screenshots-')),
    recording: { mode: 'standard', ...(screenshotTimeoutMs ? { screenshotTimeoutMs } : {}) },
  }, { driverProvider: async () => ({
    ...makeStubDriver(),
    sendRequest: async () => ({ success: true, screenshot: Buffer.from('frame').toString('base64') }),
  }) });

  screenshots()('allows a slow Flutter transition to finish beyond the failure budget', async ({ page, timeline }) => {
    const screenshot = vi.spyOn(page, 'screenshot')
      .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(Buffer.from('login')), 25_000)));
    vi.useFakeTimers();
    try {
      const pending = timeline.runSession!.checkpoint({ kind: 'screenshot', reason: 'finish', operationId: 'tap' });
      await vi.advanceTimersByTimeAsync(25_000);
      const saved = await pending;
      expect(saved.status).toBe('captured');
      expect(readFileSync(join(timeline.artifactStore.runDir, saved.artifactPaths![0]), 'utf8')).toBe('login');
      expect(timeline.runSession!.snapshot().evidenceStatus).toBe('complete');
    } finally {
      vi.useRealTimers();
      screenshot.mockRestore();
    }
  });

  screenshots(3000)('uses the whole budget for a single screenshot and still times out a stalled capture', async ({ page, timeline }) => {
    const screenshot = vi.spyOn(page, 'screenshot')
      .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(Buffer.from('settled')), 1500)))
      .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(Buffer.from('late')), 3100)));
    const write = vi.spyOn(timeline.artifactStore, 'writeScreenshot');
    vi.useFakeTimers();
    try {
      const session = timeline.runSession!;
      const pending = session.checkpoint({ kind: 'screenshot', reason: 'finish', operationId: 'navigation' });
      await vi.advanceTimersByTimeAsync(1500);
      const saved = await pending;
      expect(saved.status).toBe('captured');
      expect(readFileSync(join(timeline.artifactStore.runDir, saved.artifactPaths![0]), 'utf8')).toBe('settled');
      const stalled = session.checkpoint({ kind: 'screenshot', reason: 'start', operationId: 'stalled' });
      await vi.advanceTimersByTimeAsync(3000);
      expect(await stalled).toMatchObject({ status: 'timeout' });
      expect(session.snapshot().evidenceStatus).toBe('partial');
      await vi.advanceTimersByTimeAsync(100);
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      write.mockRestore();
      screenshot.mockRestore();
    }
  });
});

describe('createFliwrightTest scenarios', () => {
  const driver = {
    ...makeStubDriver(),
    app: {
      invoke: vi.fn(async (_capability: string, method: string) => (
        method === 'getStatus' ? { isAuthenticated: false } : undefined
      )),
    },
  };
  const test = createFliwrightTest({
    vmServiceUrl: 'ws://placeholder/ws',
    requireAssertions: false,
    mode: 'script',
    runsRoot: mkdtempSync(join(tmpdir(), 'fliwright-vitest-scenario-')),
    scenarios: {
      guest: {
        name: 'guest',
        layers: [{ kind: 'auth', state: 'guest' }],
        ready: [{ kind: 'auth', state: 'guest' }],
      },
    },
  }, { driverProvider: async () => driver });

  test.scenario('guest')('applies a named scenario before the test body', async () => {
    expect(driver.app.invoke).toHaveBeenCalledWith('auth', 'clearSession');
    expect(driver.app.invoke).toHaveBeenCalledWith('auth', 'getStatus');
  });

  const extended = extendFliwrightTest<{ project: string }>(test, {
    project: async ({}, use) => { await use('project'); },
  });
  const nested = extendFliwrightTest<{ label: string }, FliwrightFixtures & { project: string }>(extended, {
    label: async ({ project }, use) => { await use(`${project}:nested`); },
  });
  nested.scenario('guest')('retains typed project fixtures through nested scenario extensions', async ({ project, label }) => {
    expect(project.toUpperCase()).toBe('PROJECT');
    expect(label).toBe('project:nested');
  });
});

describe('extendFliwrightTest', () => {
  const base = createFliwrightTest(
    {
      vmServiceUrl: 'ws://placeholder/ws',
      requireAssertions: false,
      mode: 'script',
      runsRoot: mkdtempSync(join(tmpdir(), 'fliwright-vitest-project-fixture-')),
    },
    { driverProvider: async () => makeStubDriver() },
  );

  const test = extendFliwrightTest<{ app: { page: Page; openHome(): Promise<string> } }>(base, {
    app: async ({ page, logger }, use) => {
      await use({
        page,
        async openHome() {
          logger.info('project fixture opened home');
          return 'opened';
        },
      });
    },
  });

  test('injects project fixtures alongside core fixtures', async ({ app, page }) => {
    expect(app.page).toBe(page);
    await expect(app.openHome()).resolves.toBe('opened');
  });
});
