import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { VMServiceConnector, normalizeVmServiceUrl, type VmServiceEndpoint } from '@fliwright/core';
import type { PlanSimulator, SimulatorApp } from './WorkerAgent.js';

const execute = promisify(execFile);
async function read(program: string, args: string[], signal: AbortSignal) {
  const { stdout } = await execute(program, args, { signal, timeout: 15000 });
  return stdout.trim();
}

async function vmPid(url: string, signal: AbortSignal) {
  const connector = new VMServiceConnector();
  const abort = () => connector.disconnect({ force: true });
  signal.throwIfAborted();
  signal.addEventListener('abort', abort, { once: true });
  try {
    await connector.connect(url);
    const { pid } = await connector.sendRequest('getVM') as { pid: number };
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('No VM process identity');
    return String(pid);
  } finally {
    signal.removeEventListener('abort', abort);
    abort();
  }
}

/** Keep only the installation identity across leases. Each launch owns a fresh process and VM. */
export class PlanSimulatorApp {
  installed?: SimulatorApp;
  private running?: { app: SimulatorApp; pid?: string };

  constructor(private readonly device: string, private readonly options: PlanSimulator) {
    this.installed = options.installed;
  }

  private container(bundleId: string, signal: AbortSignal) {
    return read(this.options.xcrun, ['simctl', 'get_app_container', this.device, bundleId], signal);
  }

  async remember(url: string, parent: AbortSignal) {
    const signal = AbortSignal.any([parent, AbortSignal.timeout(15000)]);
    const pid = await vmPid(url, signal);
    const executable = await read('/bin/ps', ['-p', pid, '-o', 'comm='], signal);
    const container = dirname(executable);
    if (!container.endsWith('.app')) return;
    const command = await read('/bin/ps', ['-ww', '-p', pid, '-o', 'args='], signal);
    if (!command.startsWith(executable + ' ')) return;
    const args = command.slice(executable.length + 1).split(' ');
    // A flattened process listing cannot faithfully reproduce arguments containing spaces.
    if (!args.every(arg => /^--[\w-]+(?:=\S+)?$/.test(arg))) return;
    const bundleId = await read('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(container, 'Info.plist')], signal);
    if (/^[\w][\w.-]+$/.test(bundleId) && await this.container(bundleId, signal) === container)
      this.installed = { bundleId, container, args };
  }

  async launch(parent: AbortSignal): Promise<VmServiceEndpoint | undefined> {
    const app = this.installed;
    if (!app) return;
    const signal = AbortSignal.any([parent, AbortSignal.timeout(30000)]);
    if (await this.container(app.bundleId, signal) !== app.container) throw new Error('Simulator installation changed');
    this.running = { app };
    const output = await read(this.options.xcrun, ['simctl', 'launch', '--terminate-running-process', this.device, app.bundleId, ...app.args], signal);
    const pid = output.slice(app.bundleId.length + 2);
    if (!output.startsWith(`${app.bundleId}: `) || !/^[1-9]\d*$/.test(pid)) throw new Error('No simulator launch PID');
    this.running.pid = pid;
    // Flutter publishes the authenticated URL in the simulator unified log, not necessarily stdout.
    for (;;) {
      const logs = await read(this.options.xcrun, ['simctl', 'spawn', this.device, 'log', 'show', '--last', '30s', '--predicate',
        `processIdentifier == ${pid} AND eventMessage CONTAINS "Dart VM service is listening on"`], signal);
      const match = [...logs.matchAll(/Dart VM service is listening on (http:\/\/(?:127\.0\.0\.1|\[::1\]):\d+\/\S*)/gi)].at(-1);
      const url = match && normalizeVmServiceUrl(match[1]);
      if (url) {
        if (await vmPid(url, signal) !== pid) throw new Error('Simulator VM process mismatch');
        return { url, kind: 'direct-vm', source: 'simctl', scope: 'execution-worker', deviceId: this.device,
          appId: app.bundleId, acquiredAt: new Date().toISOString() };
      }
      await delay(300, undefined, { signal });
    }
  }

  async stop() {
    const running = this.running;
    if (!running) return;
    const signal = AbortSignal.timeout(15000);
    const { app, pid } = running;
    if (await this.container(app.bundleId, signal) !== app.container) throw new Error('Cannot confirm simulator ownership');
    try {
      await read(this.options.xcrun, ['simctl', 'terminate', this.device, app.bundleId], signal);
    } catch (error) {
      if (!pid) throw error;
      try { process.kill(Number(pid), 0); }
      catch (check) { if ((check as NodeJS.ErrnoException).code === 'ESRCH') { this.running = undefined; return; } }
      throw error;
    }
    this.running = undefined;
  }
}
