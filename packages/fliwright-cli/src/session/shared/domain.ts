import { acquireSession } from './sessions.js';
import { validateInteraction } from '../../commands/app.js';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { projectWrites, isProfile, type ProfileMethod, RpcError, type Domain, type Input } from '@fliwright/protocol';
import type { Project } from '@fliwright/server';
import { CommandRegistry } from '../../CommandRegistry.js';
import { registerMap } from '../../registry/map.js';
import { registerFlow } from '../../registry/flow.js';
import { registerDevices } from '../../registry/devices.js';
import { registerFinite } from '../../registry/finite.js';
import { registerTdd } from '../../registry/tdd.js';
import { readSession, sessionOpenCommand, sessionRequest } from '../client.js';
import { digest, load, save } from '../RecordingStore.js';

import { registerExplore } from '../../registry/explore.js';
import { registerNative } from '../../registry/native.js';

const registry = new CommandRegistry();
registerNative(registry);
registerExplore(registry);
registerMap(registry);
registerFlow(registry);
registerDevices(registry);
registerFinite(registry);
registerTdd(registry);
const pending = new Map<string, Promise<unknown>>();
function location(root: string, project: Project) {
  return join(root, 'operations', digest(JSON.stringify([project.projectId, project.runtimeRoot, project.mode])));
}
interface Receipt { signature: string; result?: unknown }
export async function executeDomain(root: string, project: Project, method: Domain | ProfileMethod, request: { sessionId?: string; operationId?: string; input: Record<string, unknown> }, signal: AbortSignal) {
  const definition = registry.definitions.get(method === 'map.preview' ? 'map.apply' : method);
  if (!definition && !isProfile(method)) throw new RpcError('METHOD_NOT_FOUND');
  const input = (definition ? definition.input.strict().parse(request.input) : request.input) as Record<string, unknown>;
  if ((input.trustProject || input.mode === 'whitebox') && project.mode !== 'whitebox') throw new RpcError('TRUST_REQUIRED');
  if (method === 'map.preview' && (input.dryRun !== true || input.approve || input.preview)) throw new RpcError('INVALID_INPUT', 2);
  if (method === 'map.apply' && input.dryRun) throw new RpcError('INVALID_INPUT', 2);
  if (method === 'app.interact') validateInteraction(input as unknown as Parameters<typeof validateInteraction>[0]);
  if (request.sessionId && (input.vmUrl || input.deviceId)) throw new RpcError('INVALID_INPUT', 2);
  const operationId = request.operationId ?? randomUUID();
  const path = location(root, project);
  const receipt = join(path, `${digest(operationId)}.json`);
  const signature = digest(JSON.stringify([method, request.sessionId, input]));
  const perform = async () => {
    const previous = await load<Receipt>(receipt).catch(error => { if (error.code !== 'ENOENT') throw new RpcError('OUTCOME_UNKNOWN'); });
    if (previous) {
      if (previous.signature !== signature) throw new RpcError('REQUEST_CONFLICT');
      if (!('result' in previous)) throw new RpcError('OUTCOME_UNKNOWN');
      return previous.result;
    }
    const cwd = project.cwd;
    const context = { cwd, requestId: operationId, signal };
    if (definition && !definition.needsApp && !request.sessionId && !definition.needsSession) {
      if (method === 'catalog') {
        const worker = await sessionOpenCommand({ cwd, offline: true }, signal);
        try { return await sessionRequest(cwd, worker.sessionId, { type: 'execute', operationId, command: method, input }, signal); }
        finally { await sessionRequest(cwd, worker.sessionId, { type: 'close' }, AbortSignal.timeout(5000)).catch(() => {}); }
      }
      if (!projectWrites.has(method)) return definition.execute(input, context);
      await mkdir(path, { recursive: true, mode: 0o700 });
      await save(receipt, { signature });
      const result = await definition.execute(input, context);
      await save(receipt, { signature, result });
      return result;
    }
    if (!request.sessionId && definition?.needsSession) throw new RpcError('SESSION_REQUIRED', 2);
    await mkdir(path, { recursive: true, mode: 0o700 });
    const sessionId = request.sessionId ?? (await acquireSession(project, { vmUrl: input.vmUrl as string | undefined }, {}, signal)).sessionId;
    const worker = await readSession(cwd, sessionId);
    const artifactRef = method === 'app.screenshot' ? `image-${randomUUID()}` : undefined;
    if (artifactRef) input.output = join(path, `${artifactRef}.png`);
    delete input.vmUrl;
    await save(receipt, { signature, generation: worker.generation, sessionId });
    let result = await sessionRequest(cwd, sessionId, { type: 'execute', operationId, command: method, input }, signal);
    if (artifactRef) {
      const bytes = await readFile(String(input.output));
      const capture = (result as { capture?: Record<string, unknown> })?.capture;
      const sha256 = digest(bytes);
      const identity = capture ? await sessionRequest(cwd, sessionId, { type: 'status' }, signal) as Record<string, unknown> : {};
      result = { artifactRef, bytes: bytes.length, sha256, ...(capture && bytes.length >= 24 && { capture: {
        ...capture, sha256, pixelWidth: bytes.readUInt32BE(16), pixelHeight: bytes.readUInt32BE(20),
        deviceId: identity.deviceId, deviceName: identity.deviceName, platform: identity.platform, osVersion: identity.osVersion,
      } }) };
      await save(join(path, `${artifactRef}.json`), result);
    }
    await save(receipt, { signature, generation: worker.generation, sessionId, result });
    return result;
  };
  const work = (pending.get(receipt) ?? Promise.resolve()).then(perform, perform);
  pending.set(receipt, work);
  try { return await work; }
  finally { if (pending.get(receipt) === work) pending.delete(receipt); }
}
export async function readImage(root: string, project: Project, { artifactRef, offset, length }: Input<'artifact.read'>) {
  if (!/^image-[0-9a-f-]{36}$/.test(artifactRef)) throw new RpcError('ARTIFACT_UNAVAILABLE');
  const path = join(location(root, project), artifactRef);
  const meta = await load<{ sha256: string }>(`${path}.json`).catch(() => undefined);
  if (!meta) throw new RpcError('ARTIFACT_UNAVAILABLE');
  const bytes = await readFile(`${path}.png`);
  if (digest(bytes) !== meta.sha256) throw new RpcError('OUTCOME_UNKNOWN');
  if (offset > bytes.length) throw new RpcError('INVALID_INPUT', 2);
  return { base64: bytes.subarray(offset, offset + length).toString('base64'), sha256: meta.sha256, offset, totalBytes: bytes.length, eof: offset + length >= bytes.length };
}
