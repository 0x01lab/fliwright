import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  readFileSync,
  openSync,
  closeSync,
  fstatSync,
  statSync,
  readSync,
} from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { rm } from 'node:fs/promises';
import type { ManagedNativeGrant } from '@fliwright/cli/run';
import { setTimeout as delay } from 'node:timers/promises';
import { writeJournal, type PlanSimulator } from './WorkerAgent.js';
import type { ExecutionLease } from '@fliwright/cloud-protocol';
import type { WorkerTimelineRecorder } from './WorkerTimelineRecorder.js';
import { recordWorkerTimelineMessage } from './worker-timeline-ipc.js';
import { NativePreparationIpc } from './NativePreparationIpc.js';
import { openCatalogWorkspace } from './catalog-workspace.js';
import type { ManagedAppAttemptRequest } from '@fliwright/core';

/** Bounded, incremental diagnostics; never read an entire build log into memory. */
export function createLogTail(directory: string, secrets: string[] = []) {
  const offsets = new Map<string, number>();
  return (): string | undefined => {
    let output = '';
    for (const name of ['commands.log', 'executor.log']) {
      let fd: number | undefined;
      try {
        fd = openSync(join(directory, name), 'r');
        const size = fstatSync(fd).size;
        const previous = offsets.get(name) ?? 0;
        const start = Math.max(previous <= size ? previous : 0, size - 1500);
        offsets.set(name, size);
        if (size === start) continue;
        const bytes = Buffer.alloc(size - start);
        const count = readSync(fd, bytes, 0, bytes.length, start);
        output += `[${name}]\n${bytes.subarray(0, count).toString('utf8')}\n`;
      } catch {
        // Logs may not exist yet or may be removed after completion.
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    }
    if (!output) return undefined;
    return secrets
      .reduce(
        (value, secret) =>
          secret ? value.split(secret).join('[redacted]') : value,
        output,
      )
      .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [redacted]')
      .replace(/(?:wss?|https?):\/\/[^\s"']+/g, '[endpoint]')
      .slice(-3000);
  };
}

function startIdentity(pid: number) {
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
    }).trim();
  } catch {
    return '';
  }
}
function groupExists(pid: number) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw e;
  }
}
async function waitForGroupExit(pid: number) {
  for (let i = 0; i < 30; i++) {
    await delay(100);
    try {
      if (!groupExists(pid)) return true;
    } catch (error) {
      // An inaccessible group is never proof of exit. Only ESRCH clears it.
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    }
  }
  return false;
}
function journalPredatesBoot(path: string): boolean {
  try {
    let bootSeconds: string | undefined;
    if (process.platform === 'darwin') {
      const bootTime = execFileSync('/usr/sbin/sysctl', ['-n', 'kern.boottime'], { encoding: 'utf8' });
      bootSeconds = /\bsec\s*=\s*(\d+)\b/.exec(bootTime)?.[1];
    } else if (process.platform === 'linux') {
      bootSeconds = /^btime (\d+)$/m.exec(readFileSync('/proc/stat', 'utf8'))?.[1];
    }
    return bootSeconds !== undefined && statSync(path).mtimeMs < Number(bootSeconds) * 1000;
  } catch {
    return false;
  }
}
const stopping = new Map<string, Promise<void>>();
/** Refuse ambiguous PID reuse instead of terminating unrelated processes. */
export function stopOwnedProcesses(directory: string): Promise<void> {
  const current = stopping.get(directory);
  if (current) return current;
  const journal = join(directory, 'process.json');
  const pending = stopGroup(journal).then(async () => {
    await rm(journal, { force: true });
    await rm(join(directory, 'secure-files'), { recursive: true, force: true });
  }).finally(() =>
    stopping.delete(directory),
  );
  stopping.set(directory, pending);
  return pending;
}
async function stopGroup(path: string) {
  if (!existsSync(path)) return;
  const owned = JSON.parse(readFileSync(path, 'utf8')) as {
    pid: number;
    start: string;
  };
  if (!Number.isSafeInteger(owned.pid) || owned.pid <= 1)
    throw new Error('Invalid owned process identity');
  try {
    if (!groupExists(owned.pid)) return;
    const actual = startIdentity(owned.pid);
    // The executor can exit before its last Flutter helper. Only observe a
    // leaderless group, and keep the slot fenced if it does not disappear.
    if (!actual && await waitForGroupExit(owned.pid)) return;
    if (!actual || !owned.start || actual !== owned.start)
      throw new Error(
        'Ambiguous owned process group; inspect locally before recovery',
      );
  } catch (error) {
    // Process groups cannot survive a host reboot, even when the new group at this PID is inaccessible.
    if (journalPredatesBoot(path)) return;
    if ((error as NodeJS.ErrnoException).code === 'EPERM' && await waitForGroupExit(owned.pid)) return;
    throw error;
  }
  // Give the executor a chance to abort its runner and export partial evidence.
  // The supervisor still owns every descendant and force-reaps the entire group.
  process.kill(owned.pid, 'SIGTERM');
  for (let i = 0; i < 150; i++) {
    try {
      if (!groupExists(owned.pid)) return;
    } catch (error) {
      // macOS can briefly deny probes while reaping the group. Wait for
      // ESRCH without sending further signals to an inaccessible group.
      if ((error as NodeJS.ErrnoException).code === 'EPERM' && await waitForGroupExit(owned.pid)) return;
      throw error;
    }
    try {
      process.kill(owned.pid, 0);
    } catch {
      break;
    }
    await delay(100);
  }
  process.kill(-owned.pid, 'SIGKILL');
  if (!await waitForGroupExit(owned.pid)) throw new Error('Owned process group did not terminate');
}
export function sanitizedEnvironment(extraKeys: string[] = []) {
  const keys = [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'LANG',
    'LC_ALL',
    'TMPDIR',
    'TEMP',
    'TMP',
    'SHELL',
    'DEVELOPER_DIR',
    'ANDROID_HOME',
    'ANDROID_SDK_ROOT',
    'JAVA_HOME',
    'PUB_CACHE',
    'SSH_AUTH_SOCK',
    ...extraKeys,
  ];
  return Object.fromEntries(
    keys
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  );
}
export async function runCommandProcess(
  command: { program: string; args: string[]; acceptExitCodes?: number[] },
  cwd: string,
  logFile: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command.program, command.args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    let stdout = '';
    const abort = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk) => {
      stdout = (stdout + String(chunk)).slice(-1024 * 1024);
      appendFileSync(logFile, chunk, { mode: 0o600 });
    });
    child.stderr.on('data', (chunk) =>
      appendFileSync(logFile, chunk, { mode: 0o600 }),
    );
    child.on('error', (e) => {
      signal?.removeEventListener('abort', abort);
      reject(e);
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) reject(new Error('Command aborted'));
      else if ((command.acceptExitCodes ?? [0]).includes(code ?? -1))
        resolve(stdout.trim());
      else
        reject(
          Object.assign(new Error(
            `Registered command failed (${command.program}, exit ${code}); inspect local diagnostics`,
          ), { exitCode: code }),
        );
    });
  });
}
export async function spawnExecution(
  lease: ExecutionLease,
  directory: string,
  signal: AbortSignal,
  onStage: (stage: string) => void,
  options: {
    mainFile: string;
    catalogRoot: string;
    flutterBin: string;
    simulator?: PlanSimulator;
    resetCommands: Array<{
      program: string;
      args: string[];
      acceptExitCodes?: number[];
    }>;
    allowedEnv?: string[];
    timeline?: WorkerTimelineRecorder;
    prepareNative?: (project: string) => Promise<ManagedNativeGrant | undefined>;
    prepareNativeAttempt?: (project: string, request: ManagedAppAttemptRequest, signal: AbortSignal) => Promise<void>;
  },
) {
  signal.throwIfAborted();
  const prepareSpan = await options.timeline?.channel.startSpan('execution.prepare');
  const jobPath = join(directory, 'job.json');
  writeJournal(jobPath, {
    lease,
    directory,
    catalogRoot: options.catalogRoot,
    flutterBin: options.flutterBin,
    simulator: options.simulator,
    resetCommands: options.resetCommands,
    nativeSupervisor: true,
  });
  let child: ChildProcess | undefined;
  let ready = false;
  let nativeRequested = false;
  let project: string | undefined;
  try { project = openCatalogWorkspace(options.catalogRoot, lease.request).project; }
  catch { /* The executor records unavailable workspaces in its timeline. */ }
  return new Promise<import('./WorkerAgent.js').ExecutionResult>(
    (resolve, reject) => {
      child = spawn(process.execPath, [options.mainFile, 'execute', jobPath], {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        env: sanitizedEnvironment(options.allowedEnv),
      });
      const nativePreparation = project === undefined ? undefined : new NativePreparationIpc({ project,
        signal, prepare: options.prepareNativeAttempt,
        send: message => { if (child?.connected) child.send(message, () => {}); },
      });
      child.once('disconnect', () => nativePreparation?.dispose());
      const abort = () => {
        void stopOwnedProcesses(directory).catch(() => {});
      };
      signal.addEventListener('abort', abort, { once: true });
      child.stdout?.on('data', (chunk) =>
        appendFileSync(join(directory, 'executor.log'), chunk, { mode: 0o600 }),
      );
      child.stderr?.on('data', (chunk) =>
        appendFileSync(join(directory, 'executor.log'), chunk, { mode: 0o600 }),
      );
      child.on('message', (message) => {
        if (nativePreparation?.handle(message)) return;
        recordWorkerTimelineMessage(child!, message, options.timeline);
        if (message && typeof message === 'object') {
          if ('nativeOwnership' in message) {
            const request = message.nativeOwnership as { id?: unknown; project?: unknown };
            if (request && typeof request.id === 'string' && request.id.length <= 100) {
              const valid = !nativeRequested && typeof request.project === 'string'
                && project !== undefined && resolvePath(request.project) === project;
              nativeRequested = true;
              void (async () => {
                try {
                  if (!valid || !options.prepareNative) throw new Error('Invalid native ownership request.');
                  const grant = await options.prepareNative(request.project as string);
                  if (child?.connected) child.send({ nativeOwnershipReply: { id: request.id, ok: true, grant } }, () => {});
                } catch {
                  if (child?.connected) child.send({ nativeOwnershipReply: { id: request.id, ok: false } }, () => {});
                }
              })();
            }
          }
          if ('ready' in message && message.ready === true && !ready) { ready = true; void options.timeline?.channel.finishSpan(prepareSpan, 'succeeded'); }
          if ('stage' in message && typeof message.stage === 'string')
            onStage(message.stage);
          if ('done' in message && message.done === true)
            try {
              resolve(
                JSON.parse(
                  readFileSync(join(directory, 'result.json'), 'utf8'),
                ),
              );
            } catch {
              reject(new Error('Missing executor result'));
            }
        }
      });
      child.on('error', (e) => {
        nativePreparation?.dispose();
        void options.timeline?.channel.finishSpan(prepareSpan, 'failed', { error: { code: 'preparation_failed', message: 'Execution preparation failed' } });
        signal.removeEventListener('abort', abort);
        reject(e);
      });
      child.on('close', () => {
        nativePreparation?.dispose();
        if (!ready) void options.timeline?.channel.finishSpan(prepareSpan, signal.aborted ? 'interrupted' : 'failed', {
          reason: signal.aborted ? 'shutdown' : 'process_exit', error: { code: 'preparation_failed', message: 'Execution preparation failed' },
        });
        signal.removeEventListener('abort', abort);
        try {
          resolve(
            JSON.parse(readFileSync(join(directory, 'result.json'), 'utf8')),
          );
        } catch {
          reject(new Error('Executor ended without a durable result'));
        }
      });
      if (!child.pid) {
        reject(new Error('Failed to create executor'));
        return;
      }
      // The executor waits for go; it cannot touch devices before ownership is durable.
      const start = startIdentity(child.pid);
      writeJournal(join(directory, 'process.json'), { pid: child.pid, start });
      child.send({ go: true });
      if (signal.aborted) abort();
    },
  );
}
