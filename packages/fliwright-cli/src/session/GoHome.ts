import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { createJiti } from 'jiti';
import { createNoopLogger, MockRuntime, resolveFliwrightProjectRoot, type FliwrightDriver } from '@fliwright/core';
import { loadConfig, type GoHomeContext } from '../config.js';
import { withAppSession } from '../capabilities/session.js';
import type { CliRunResult } from '../reporter.js';
import { classifyError, CliError } from '../CommandRegistry.js';

export const goHomeTimeoutMs = 20_000;

type GoHome = (context: GoHomeContext) => void | Promise<void>;

function invalidHook(reason: string): never {
  throw new CliError('INVALID_INPUT', 'lifecycle.goHome ' + reason, 2);
}

async function loadHook(cwd: string): Promise<GoHome | undefined> {
  const root = await realpath(resolveFliwrightProjectRoot(cwd));
  const path = (await loadConfig(root)).lifecycle?.goHome;
  if (path === undefined) return;
  if (typeof path !== 'string' || !path.trim() || isAbsolute(path)) invalidHook('must be a project-relative module path.');
  const file = await realpath(resolve(root, path)).catch(() => invalidHook('module not found: ' + path));
  const local = relative(root, file);
  if (!local || isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) invalidHook('must stay inside the project.');
  const loader = createJiti(import.meta.url, { moduleCache: false, fsCache: false });
  const module = await loader.import<{ goHome?: GoHome }>(file);
  if (typeof module.goHome !== 'function') invalidHook('requires a named goHome export in ' + path);
  return module.goHome;
}

/** Run under the existing endpoint lease. A project promise may never settle, even after driver disposal. */
export async function runGoHome(driver: FliwrightDriver, cwd: string, signal: AbortSignal) {
  signal.throwIfAborted();
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    const hook = await Promise.race([loadHook(cwd), cancelled]);
    signal.throwIfAborted();
    if (!hook) {
      await Promise.race([driver.page.resetToHome(), cancelled]);
      return { reset: true, method: 'page.resetToHome' } as const;
    }
    await Promise.race([hook({ driver, page: driver.page, mock: new MockRuntime(driver.mock),
      logger: createNoopLogger(), signal }), cancelled]);
    return { reset: true, method: 'lifecycle.goHome' } as const;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

/** Pin cleanup to this job's app even if an editor switches sessions during the run. */
export async function resetTestApp(cwd: string, vmUrl: string, parent: AbortSignal): Promise<NonNullable<CliRunResult['homeReset']>> {
  const deadline = AbortSignal.timeout(goHomeTimeoutMs);
  const signal = AbortSignal.any([parent, deadline]);
  try {
    const { method } = await withAppSession({ cwd, signal, skipProjectConfig: true },
      ({ driver }) => runGoHome(driver, cwd, signal), { resolveVmUrl: async () => vmUrl });
    return { status: 'succeeded', method };
  } catch (error) {
    const failure = classifyError(signal.aborted ? signal.reason : error);
    const message = deadline.aborted ? 'Returning home timed out after 20 seconds.' : failure.message.replaceAll(vmUrl, '[redacted]');
    return { status: 'failed', code: failure.code, message };
  }
}
