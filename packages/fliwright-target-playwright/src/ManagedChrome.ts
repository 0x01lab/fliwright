import { spawn, type ChildProcess } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

export interface ManagedChromeOptions {
  executablePath: string;
  userDataDir: string;
  args?: readonly string[];
  startupTimeoutMs?: number;
}

export interface ManagedChromeProcess {
  endpointURL: string;
  process: ChildProcess;
}

export async function stopManagedChrome(process: ChildProcess, requestedShutdown = false): Promise<void> {
  if (process.pid === undefined) return;
  const waitForClose = () => new Promise<void>(resolve => {
    if (process.exitCode !== null || process.signalCode !== null) return resolve();
    process.once('close', () => resolve());
    process.once('error', () => resolve());
  });
  if (process.exitCode !== null || process.signalCode !== null) return;
  const closed = waitForClose();
  const waitForExit = (timeout: number) => Promise.race([closed.then(() => true), delay(timeout, false, { ref: false })]);
  if (requestedShutdown && await waitForExit(1_000)) return;
  process.kill('SIGTERM');
  if (await waitForExit(3_000)) return;
  process.kill('SIGKILL');
  if (!await waitForExit(2_000)) throw new Error('Managed Chrome process did not stop after SIGKILL');
}

export function validateManagedChrome(options: ManagedChromeOptions): void {
  if (!options.executablePath.trim()) throw new Error('Managed Chrome requires an executable path');
  if (!isAbsolute(options.userDataDir)) throw new Error('Managed Chrome userDataDir must be an absolute path');
  if (!Number.isSafeInteger(options.startupTimeoutMs ?? 30_000) || (options.startupTimeoutMs ?? 30_000) < 1) {
    throw new Error('Managed Chrome startup timeout must be a positive integer');
  }
  if (options.args?.some(argument => /^(--user-data-dir|--remote-debugging-(address|port|pipe))(=|$)/.test(argument))) {
    throw new Error('Managed Chrome arguments cannot override the profile or loopback CDP endpoint');
  }
}

export async function launchManagedChrome(options: ManagedChromeOptions, context: { deadlineMs: number; signal: AbortSignal }): Promise<ManagedChromeProcess> {
  validateManagedChrome(options);
  context.signal.throwIfAborted();
  const timeout = Math.min(context.deadlineMs - Date.now(), options.startupTimeoutMs ?? 30_000, 2_147_483_647);
  if (timeout < 1) throw new Error('Managed Chrome startup deadline expired');
  const chrome = spawn(options.executablePath, [
    ...(options.args ?? []),
    `--user-data-dir=${options.userDataDir}`,
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  const stderr = createInterface({ input: chrome.stderr });
  try {
    const endpointURL = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('Managed Chrome CDP did not become ready before the startup deadline')), timeout);
      function finish(error?: Error, endpoint?: string) {
        clearTimeout(timer);
        context.signal.removeEventListener('abort', cancel);
        chrome.off('exit', exited);
        stderr.off('line', readLine);
        if (error) reject(error);
        else resolve(endpoint!);
      }
      const cancel = () => finish(context.signal.reason);
      const exited = () => finish(new Error('Chrome closed before CDP became ready. Close any Chrome window already using this wallet profile and retry.'));
      const readLine = (line: string) => {
        const match = /^DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\da-f-]+)$/i.exec(line.trim());
        if (match) finish(undefined, match[1]);
      };
      context.signal.addEventListener('abort', cancel, { once: true });
      chrome.once('exit', exited);
      chrome.on('error', error => finish(new Error('Could not start or control managed Chrome.', { cause: error })));
      stderr.on('line', readLine);
    });
    return { endpointURL, process: chrome };
  } catch (error) {
    await stopManagedChrome(chrome);
    throw error;
  } finally {
    stderr.close();
    chrome.stderr.resume();
  }
}
