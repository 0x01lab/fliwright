import { SharedRecording, sharedOperation, sharedProfile } from '@fliwright/cli/run';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EndpointLeaseManager,
  normalizeMockEndpointConfig, normalizeVmServiceUrl, resolveFliwrightRuntimeRoot,
  type EndpointLease } from '@fliwright/core';
import { ProjectResources, ResourceError } from './resources.js';

// Resolve the installed CLI next to its public entry, never the project's executable or a shell string.
const cli = fileURLToPath(new URL('index.js', import.meta.resolve('@fliwright/cli')));
const tools = { ...process.env, FLIWRIGHT_SESSION: '', PATH: `${process.env.PATH ?? ''}:/usr/bin:/bin:/usr/sbin:/sbin` };
const leases = new EndpointLeaseManager();

export async function inventory(cwd: string, signal: AbortSignal) {
  return sharedOperation('devices.list', {}, { cwd, signal, requestId: randomUUID() });
}

interface Operation { id: string; state: string; output: string }
type Params = Record<string, unknown>;

export class ResourceActions {
  private operation?: Operation;
  private child?: ChildProcess;
  private capture?: SharedRecording;
  private closed = false;

  close() {
    this.closed = true;
    this.cancel();
    this.capture?.close();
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

  private async stopRecording(cwd: string) {
    const capture = this.capture;
    if (!capture) throw new ResourceError('not-recording');
    this.capture = undefined;
    try {
      const result = await capture.stop();
      const directory = join(resolveFliwrightRuntimeRoot({ projectRoot: cwd }), 'studio', result.taskId);
      const artifact = join(directory, 'recording.flow.json');
      const bytes = await capture.flow();
      await mkdir(directory, { recursive: true });
      await writeFile(artifact, bytes);
      return { message: `${result.state} · ${result.operationCount} operations`, artifact, artifactRef: result.artifactRef };
    } finally { capture.close(); }
  }

  async perform(cwd: string, params: Params, resources: ProjectResources) {
    const { action, path, revision } = params;
    if (action === 'status' || action === 'cancel') {
      if (!this.operation || params.id !== this.operation.id) throw new ResourceError('unknown-run');
      if (action === 'cancel') this.cancel();
      return this.operation;
    }
    if (action === 'stopRecording') return this.stopRecording(cwd);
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
    if (action === 'record') {
      const capture = await SharedRecording.open(cwd, { vmUrl: endpoint, testName: 'Studio recording' });
      if (this.closed) { capture.close(); throw new ResourceError('resource-busy'); }
      this.capture = capture;
      return { message: 'Recording', taskId: capture.task.taskId };
    }
    const context = { cwd, signal: AbortSignal.timeout(90000), requestId: randomUUID() };
    if (action === 'probe') {
      const status = await sharedOperation('app.status', { vmUrl: endpoint }, context);
      return { message: `Connected · ${status.dartSdkVersion ?? 'Flutter'}` };
    }
    if (action === 'screenshot' || action === 'longScreenshot') {
      const image = await sharedOperation('app.screenshot', { vmUrl: endpoint, fullPage: action === 'longScreenshot' }, context);
      return { message: 'Screenshot captured', artifact: String(image.path) };
    }
    if (!file || this.closed) throw new ResourceError('invalid-operation');
    const ref = { path: file.path, revision: file.revision };
    if (file.kind === 'http') {
      const rule = normalizeMockEndpointConfig(JSON.parse(file.source)).rules[index];
      if (action !== 'routes' && (!rule || (action !== 'apply' && action !== 'remove'))) throw new ResourceError('select-rule');
      const method = action === 'routes' ? 'mock.routes' : action === 'apply' ? 'mock.applyProfile' : 'mock.remove';
      const current = await sharedProfile<{ activeRoutes: unknown[]; ruleName?: string }>(cwd, endpoint, method,
        action === 'routes' ? ref : { ...ref, ruleName: rule.name });
      return { message: current.activeRoutes.length ? `Active · ${current.ruleName ?? 'external route'}` : 'No active rule' };
    }
    if (file.kind === 'form') {
      if (action === 'analyze') {
        const result = await sharedProfile<{ fields: { selector: string; semanticType: string }[] }>(cwd, endpoint, 'form.analyze', ref);
        return { message: result.fields.map(field => `${field.selector} · ${field.semanticType}`).join('\n') || 'No fields found' };
      }
      if (action === 'fill') {
        const result = await sharedProfile<{ filled: number; skipped: number; errors: unknown[] }>(cwd, endpoint, 'form.fill', ref);
        return { message: `Filled ${result.filled} · Skipped ${result.skipped} · Errors ${result.errors.length}` };
      }
    }
    if (file.kind === 'ws') {
      if (action === 'calls') {
        type Call = { direction: string; connection: string; channel?: string };
        const { items } = await sharedProfile<{ items: Call[] }>(cwd, endpoint, 'ws.calls', { limit: 200 });
        return { message: items.slice(-50).map(c => `${c.direction} · ${c.connection} · ${c.channel ?? ''}`).join('\n') || 'No calls' };
      }
      if (action === 'push' && index >= 0) {
        const result = await sharedProfile<{ deliveredSessions: number }>(cwd, endpoint, 'ws.push', { ...ref, index });
        return { message: `Delivered to ${result.deliveredSessions} sessions` };
      }
      if (action === 'apply') await sharedProfile(cwd, endpoint, 'ws.apply', ref);
      else if (action === 'remove') await sharedProfile(cwd, endpoint, 'ws.clear', {});
      else throw new ResourceError('select-push');
      return { message: action === 'apply' ? 'Profile applied' : 'Rules cleared' };
    }
    throw new ResourceError('invalid-operation');
  }
}
