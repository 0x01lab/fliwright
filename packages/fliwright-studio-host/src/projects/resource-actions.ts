import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildFlowFromRecording, EndpointLeaseManager, FliwrightDriver, mockRuleController,
  normalizeMockEndpointConfig, normalizeVmServiceUrl, resolveFliwrightRuntimeRoot, toProjectFlowDocument,
  type EndpointLease } from '@fliwright/core';
import { analyzeFormCapability, fillFormCapability } from '@fliwright/cli/capabilities/form';
import { ProjectResources, ResourceError } from './resources.js';

// Resolve the installed CLI next to its public entry, never the project's executable or a shell string.
const cli = fileURLToPath(new URL('index.js', import.meta.resolve('@fliwright/cli')));
const tools = { ...process.env, FLIWRIGHT_SESSION: '', PATH: `${process.env.PATH ?? ''}:/usr/bin:/bin:/usr/sbin:/sbin` };
const leases = new EndpointLeaseManager();

export async function inventory(cwd: string, signal: AbortSignal) {
  const { stdout } = await promisify(execFile)(process.execPath, [cli, 'devices', 'list', '--json'], { cwd, env: tools, signal });
  return JSON.parse(stdout).data;
}

interface Operation { id: string; state: string; output: string }
type Params = Record<string, unknown>;

export class ResourceActions {
  private operation?: Operation;
  private child?: ChildProcess;
  private capture?: { driver: FliwrightDriver; lease: EndpointLease; directory: string };
  private closed = false;

  close() {
    this.closed = true;
    this.cancel();
    if (this.capture) void this.stopRecording().catch(() => {});
  }

  private cancel() {
    const child = this.child;
    if (!child || !this.operation) return;
    this.operation.state = 'stopping';
    child.kill('SIGTERM');
    setTimeout(() => { if (this.child === child) child.kill('SIGKILL'); }, 4000).unref();
  }

  private run(cwd: string, file: string, direct: boolean, input: Params, lease?: EndpointLease) {
    const operation: Operation = { id: randomUUID(), state: 'running', output: '' };
    const endpoint = String(input.vmUrl ?? '');
    const env = { ...tools, FLIWRIGHT_PROJECT_ROOT: cwd, FLIWRIGHT_VM_SERVICE_URL: endpoint, FLIWRIGHT_VM_URL: endpoint };
    const child = spawn(process.execPath, direct ? [resolve(cwd, file)] : [cli, 'run', '--input', '-'], { cwd, env });
    this.child = child;
    this.operation = operation;
    child.stdin.on('error', () => {});
    child.stdin.end(direct ? undefined : JSON.stringify(input));
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', chunk => {
      output = (output + chunk).slice(-16000);
      operation.output = endpoint ? output.replaceAll(endpoint, '[VM Service]') : output;
    });
    child.once('error', () => { output = 'Unable to start runner'; });
    child.once('close', code => {
      operation.state = operation.state === 'stopping' ? 'cancelled' : code === 0 ? 'passed' : 'failed';
      operation.output = endpoint ? output.replaceAll(endpoint, '[VM Service]') : output;
      this.child = undefined;
      void lease?.release().catch(() => {});
    });
    return operation;
  }

  private async stopRecording() {
    const capture = this.capture;
    if (!capture) throw new ResourceError('not-recording');
    this.capture = undefined;
    const { driver, lease, directory } = capture;
    try {
      const result = await lease.run(() => driver.recorder.stop());
      const flow = buildFlowFromRecording({ frames: result.frames, operations: result.operations, testName: 'Studio recording' });
      const artifact = join(directory, 'recording.flow.json');
      await writeFile(artifact, JSON.stringify(toProjectFlowDocument(flow, directory), null, 2));
      return { message: `${result.status} · ${result.operations.length} operations`, artifact };
    } finally { await driver.dispose().finally(() => lease.release()); }
  }

  async perform(cwd: string, params: Params, resources: ProjectResources) {
    const { action, path, revision } = params;
    if (action === 'status' || action === 'cancel') {
      if (!this.operation || params.id !== this.operation.id) throw new ResourceError('unknown-run');
      if (action === 'cancel') this.cancel();
      return this.operation;
    }
    if (action === 'stopRecording') return this.stopRecording();
    if (this.child || this.capture || this.closed) throw new ResourceError('resource-busy');
    const file = typeof path === 'string' && typeof revision === 'string' ? await resources.document(cwd, path, revision) : undefined;
    const endpoint = typeof params.vmUrl === 'string' && params.vmUrl ? normalizeVmServiceUrl(params.vmUrl) : undefined;
    if (params.vmUrl && !endpoint) throw new ResourceError('invalid-vm-url');
    const index = typeof params.index === 'number' ? params.index : -1;
    if (action === 'run' && file && (file.kind === 'script' || file.kind === 'test')) {
      const direct = file.kind === 'script' && !/\.script\./.test(file.path) && !/['"]@fliwright\/vitest['"]/.test(file.source);
      const input: Params = { test: file.path };
      if (endpoint) input.vmUrl = endpoint;
      else if (typeof params.deviceId === 'string' && params.deviceId) input.deviceId = params.deviceId;
      if (params.selection) input.caseSelection = params.selection;
      const lease = direct && endpoint ? await leases.acquire(endpoint, { signal: AbortSignal.timeout(3000) }) : undefined;
      if (this.closed) { await lease?.release(); throw new ResourceError('resource-busy'); }
      return this.run(cwd, file.path, direct, input, lease);
    }
    if (!endpoint) throw new ResourceError('vm-url-required');
    const lease = await leases.acquire(endpoint, { signal: AbortSignal.timeout(3000) });
    const driver = new FliwrightDriver({ projectRoot: cwd });
    const directory = join(resolveFliwrightRuntimeRoot({ projectRoot: cwd }), 'studio', randomUUID());
    try {
      return await lease.run(async () => {
        await driver.connect(endpoint);
        if (this.closed) throw new ResourceError('resource-busy');
        if (action === 'probe') return { message: `Connected · ${driver.sdkVersion ?? 'Flutter'} · Bridge ${driver.bridgeProtocolVersion ?? 'unknown'}` };
        if (action === 'record') {
          await mkdir(directory, { recursive: true });
          await driver.recorder.start({ artifactDirectory: directory, captureScreenshots: true });
          if (this.closed) { await driver.recorder.stop(); throw new ResourceError('resource-busy'); }
          this.capture = { driver, lease, directory };
          return { message: 'Recording' };
        }
        if (action === 'screenshot' || action === 'longScreenshot') {
          const image = await driver.page.screenshot({ fullPage: action === 'longScreenshot' });
          await mkdir(directory, { recursive: true });
          const artifact = join(directory, 'capture.png');
          await writeFile(artifact, image);
          return { message: 'Screenshot captured', artifact };
        }
        if (file?.kind === 'http') {
          const { endpoint, method, rules } = normalizeMockEndpointConfig(JSON.parse(file.source));
          const rule = rules[index];
          const active = async () => (await mockRuleController.listFlutterRoutes(driver.mock))
            .find(route => route.path === endpoint && route.method?.toUpperCase() === method.toUpperCase());
          if (action === 'apply' && rule) await mockRuleController.applyFlutterRule(driver.mock, endpoint, method, rule);
          else if (action === 'remove' && rule) {
            if (mockRuleController.parseRouteId((await active())?.id)?.ruleName !== rule.name) throw new ResourceError('rule-not-active');
            await mockRuleController.removeFlutterRule(driver.mock, endpoint, method);
          } else if (action !== 'routes') throw new ResourceError('select-rule');
          const current = await active();
          const name = mockRuleController.parseRouteId(current?.id)?.ruleName;
          return { message: current ? `Active · ${name ?? 'external route'}` : 'No active rule' };
        }
        if (file?.kind === 'form') {
          const options = { rulesFile: resolve(cwd, file.path), requireRuleMatch: true };
          if (action === 'analyze') {
            const result = await analyzeFormCapability(driver, options);
            return { message: result.fields.map(field => `${field.selector} · ${field.semanticType}`).join('\n') || 'No fields found' };
          }
          if (action === 'fill') {
            const result = await fillFormCapability(driver, options);
            return { message: `Filled ${result.filled} · Skipped ${result.skipped} · Errors ${result.errors.length}` };
          }
        }
        if (file?.kind === 'ws') {
          const profile = JSON.parse(file.source);
          const ws = driver.websocketMock;
          if (!await ws.isSupported()) throw new ResourceError('websocket-unavailable');
          if (action === 'apply') await ws.setRules(profile.rules);
          else if (action === 'remove') await ws.clearRules();
          else if (action === 'calls') return { message: (await ws.getCalls()).slice(-50).map(c => `${c.direction} · ${c.connection} · ${c.channel ?? ''}`).join('\n') || 'No calls' };
          else if (action === 'push' && profile.pushes?.[index]) {
            const result = await ws.push(profile.pushes[index]);
            return { message: `Delivered to ${result.deliveredSessions} sessions` };
          } else throw new ResourceError('select-push');
          return { message: action === 'apply' ? 'Profile applied' : 'Rules cleared' };
        }
        throw new ResourceError('invalid-operation');
      });
    } finally {
      if (!this.capture) await driver.dispose().finally(() => lease.release());
    }
  }
}
