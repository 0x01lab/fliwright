import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

export const protocolVersion = 1;
// Increase for Server upgrades, including changes within one package version.
// This number orders compatible builds. It never partitions the socket namespace.
export const serverRevision = 11;
export const maxFrameBytes = 4 * 1024 * 1024;
export const maxPending = 64;
export const maxQueuedBytes = 2 * maxFrameBytes;
export type Params = Record<string, unknown>;
export class RpcError extends Error {
  constructor(readonly code: string, readonly exitCode = 4, readonly details?: unknown) { super(code); }
}
const id = z.string().min(1);
const count = z.number().int().nonnegative().safe();
const permission = z.enum(['readStatic', 'observe', 'execute', 'control', 'write', 'whitebox', 'external']);
export type Permission = z.infer<typeof permission>;
const permissions = permission.array();
const project = { projectHandle: id };
const session = { ...project, sessionId: id };
const operation = { operationId: id };
const appControl = z.object({ ...project, ...operation, runId: id }).strict();
const simulatorId = z.string().uuid();
const avdName = z.string().max(256).regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/);
const observation = { view: z.literal('observation').optional() };
const task = { ...project, taskId: id, runId: id };
const control = z.object({ ...task, ...operation, expectedEpoch: count }).strict();
const page = { limit: count.min(1).max(200).optional(), cursor: id.optional() };
const target = z.union([z.object({ vmUrl: id, deviceId: id.optional(), deviceName: id.optional(), appName: id.optional() }).strict(), z.object({ deviceId: id }).strict(), z.object({ sessionId: id }).strict()]);
const options = z.object({ config: id.optional(), target: id.optional(), scenario: id.optional(), projectId: id.optional(), flutterArgs: z.array(z.string()).optional() }).strict();
export const request = z.object({ jsonrpc: z.literal('2.0'), id, method: id, params: z.record(z.unknown()) }).strict();
export const hello = z.object({ instanceId: id, serverVersion: id, serverRevision: count.optional(), workerVersion: id, protocolVersion: count, capabilities: id.array(), maxFrameBytes: count, pid: count.optional() });
export type Hello = z.infer<typeof hello>;
const domain = z.object({ ...project, input: z.record(z.unknown()), sessionId: id.optional(), operationId: id.optional() }).strict();
const mutation = domain.extend(operation);
export const domains = {
  doctor: domain, catalog: domain, 'native.doctor': domain, 'native.recovery.inspect': domain, 'native.recovery.verify': domain,
  'artifacts.show': domain, 'artifacts.failures': domain, 'artifacts.timeline': domain,
  'map.plan': domain, 'map.discard': mutation, 'map.preview': domain,
  'flow.bind-figma': mutation, 'flow.review-bundle': mutation, 'explore.handoff': domain,
  'explore.notebook.device': mutation, 'explore.notebook.list': domain, 'explore.notebook.init': mutation, 'explore.notebook.status': domain, 'explore.notebook.graph': domain,
  'explore.notebook.events': domain, 'explore.notebook.control': mutation, 'explore.notebook.discover': mutation,
  'explore.notebook.resource': mutation, 'explore.notebook.link': mutation, 'explore.notebook.visit': mutation,
  'explore.notebook.focus': mutation, 'explore.notebook.block': mutation, 'explore.notebook.path': domain, 'explore.notebook.report': domain,
  'map.apply': mutation, 'map.status': domain, 'map.coverage': domain, 'map.evidence': domain, 'map.summary': domain,
  'map.surfaces': domain, 'map.changes': domain, 'map.path': domain, 'map.history': domain, 'map.diff': domain,
  'flow.list': domain, 'flow.get': domain, 'flow.validate': domain, 'flow.review-plan': domain, 'flow.agent-spec': domain,
  'project.config': domain, 'devices.discoverVm': domain, 'devices.select': domain,
  'devices.list': domain, 'app.status': domain, 'app.snapshot': domain, 'app.find': domain, 'app.observe': domain,
  'app.source-map': domain, 'app.diagnostics': mutation, 'app.reload': mutation, 'app.screenshot': mutation,
  'app.debug-snapshot': mutation, 'app.interact': mutation, 'scenario.list': domain, 'scenario.resolve': domain,
  'scenario.apply': mutation, 'scenario.reset': mutation, 'mock.list': domain, 'mock.status': domain, 'mock.calls': domain,
  'mock.apply': mutation, 'mock.clear-calls': mutation, 'mock.reset': mutation,
  'tdd.status': domain, 'tdd.focus': mutation, 'tdd.sync': mutation, 'tdd.scenario': mutation, 'tdd.stop': mutation, 'tdd.reconnect': mutation,
};
export type Domain = keyof typeof domains;
export function isDomain(name: string): name is Domain { return Object.hasOwn(domains, name); }
const file = { path: id, revision: id };
const writeSession = { ...session, ...operation };
export const profiles = {
  'app.handshake': z.object(session).strict(), 'app.resetHome': z.object(writeSession).strict(),
  'state.list': z.object(session).strict(), 'state.status': z.object(session).strict(),
  'state.read': z.object({...session,key:id}).strict(), 'state.override': z.object({...writeSession,key:id,value:z.unknown()}).strict(),
  'state.watch': z.object({...writeSession,key:id}).strict(), 'state.unwatch': z.object({...writeSession,key:id}).strict(),
  'state.changes': z.object({...session,key:id,afterSeq:count}).strict(),
  'mock.debug': z.object(session).strict(), 'mock.active': z.object(session).strict(),
  'mock.clearRoutes': z.object(writeSession).strict(),
  'mock.route': z.object({...writeSession,endpoint:id,response:z.record(z.unknown())}).strict(),
  'mock.removeRoute': z.object({...writeSession,endpoint:id,method:id}).strict(),
  'ws.supported': z.object(session).strict(),
  'ws.setRules': z.object({...writeSession,rules:z.array(z.record(z.unknown()))}).strict(),
  'ws.send': z.object({...writeSession,push:z.record(z.unknown())}).strict(),
  'ws.apply': z.object({ ...writeSession, ...file }).strict(),
  'ws.clear': z.object(writeSession).strict(), 'ws.clearCalls': z.object(writeSession).strict(),
  'ws.push': z.object({ ...writeSession, ...file, index: count }).strict(),
  'ws.rules': z.object(session).strict(), 'ws.calls': z.object({ ...session, ...page }).strict(),
  'form.analyze': z.object({ ...session, path:id.optional(),revision:id.optional(),dataIndex:count.optional() }).strict(),
  'form.fill': z.object({ ...writeSession, path:id.optional(),revision:id.optional(),dataIndex:count.optional(),fields:z.array(z.string()).optional() }).strict(),
  'mock.applyProfile': z.object({ ...writeSession, ...file, ruleName: id }).strict(),
  'mock.remove': z.object({ ...writeSession, ...file, ruleName: id }).strict(),
  'mock.routes': z.object({ ...session, ...file }).strict(),
};
export type ProfileMethod = keyof typeof profiles;
export function isProfile(name: string): name is ProfileMethod { return Object.hasOwn(profiles, name); }
export const projectWrites = new Set<string>(Object.entries(domains).filter(([name, schema]) =>
  schema === mutation && /^(map|flow|explore)\./.test(name)).map(([name]) => name));
export const externalJobs = new Set<string>(['proposal','flow.clean', 'flow.review-capture-figma', 'explore.check-agent', 'explore.delegate', 'explore.review']);
export const sessionJobs = new Set<string>(['tdd.start','tdd.cycle','map.refresh','app.discover','flow.review-capture-runtime','flow.review-run']);
export const isolatedKinds = ['proposal','init','native.prepare','native.snapshot','native.recovery.restore','mock.start','artifacts.diagnose',
  'tdd.start','tdd.cycle','explore.check-agent','explore.plan','explore.path','explore.delegate','explore.review','run', 'script', 'artifacts.report', 'artifacts.export', 'recording.verify',
  'map.rebuild', 'map.impact', 'discover.index', 'flow.clean', 'flow.generate-test', 'flow.review-report', 'flow.review-capture-figma',
  'flow.review-capture-runtime', 'flow.review-run', 'app.discover', 'map.refresh', 'generate-test'] as const;
export const inputs = {
  'proposal.approve': z.object({...project,...operation,taskId:id,approved:z.literal(true)}).strict(),
  'proposal.discard': z.object({...project,...operation,taskId:id}).strict(),
  'resources.list': z.object({...project, scriptPatterns:z.array(z.string().min(1).max(512)).max(32).optional()}).strict(),
  'resources.read': z.object({ ...project, path: id, revision: id.optional() }).strict(),
  'resources.write': z.object({ ...project, ...operation, path: id, revision: id.nullable(), source: z.string().max(655360) }).strict(),
  'map.live': z.object(project).strict(),
  'map.snapshot': z.object(project).strict(),
  ...profiles,
  ...domains,
  'server.hello': z.object({ client: id, clientVersion: id, protocolVersions: count.array().nonempty(), capabilities: id.array() }).strict(),
  'server.status': z.object({}).strict(),
  'simulators.logs': z.object({ id: id.max(512), after: count.optional(), before: count.optional() }).strict(),
  'simulators.list': z.object({ refresh: z.boolean().optional() }).strict(),
  'simulators.boot': z.object({
    ...operation, id: z.union([simulatorId, id.max(260).regex(/^avd:[A-Za-z0-9_][A-Za-z0-9_.-]*$/)]),
  }).strict(),
  'simulators.shutdown': z.union([
    z.object({ ...operation, id: simulatorId }).strict(),
    z.object({ ...operation, id: id.regex(/^emulator-[0-9]+$/), avdName }).strict(),
  ]),
  'simulators.delete': z.object({
    ...operation, confirmed: z.literal(true),
    targets: z.array(z.object({ id: id.max(512), token: z.string().regex(/^[a-f0-9]{64}$/) }).strict())
      .min(1).max(100).refine(rows => new Set(rows.map(row => row.id)).size === rows.length),
  }).strict(),
  'server.restart': z.object({ instanceId: id, serverRevision: count.optional(), ...operation }).strict(),
  'server.stop': z.object({ instanceId: id, ...operation }).strict(),
  'project.open': z.object({ path: id, runtimeRoot: id.optional(), mode: z.enum(['blackbox', 'whitebox']), requestedPermissions: permissions }).strict(),
  'project.close': z.object(project).strict(),
  'project.authorize': z.object({ ...project, ...operation, permissions, purpose: id, expiresAt: z.string().datetime() }).strict(),
  'project.confirm': z.object({ ...project, ...operation, challengeId: id, approved: z.boolean() }).strict(),
  'project.revoke': z.object({ ...project, ...operation, grantId: id }).strict(),
  'app.configurations': z.object(project).strict(),
  'app.logs': z.object({ ...project, runId: id, after: count.optional() }).strict(),
  'app.list': z.object(project).strict(),
  'app.subscribe': z.object(project).strict(),
  'app.launch': z.object({ ...project, ...operation, configuration: id, deviceId: id.max(512).regex(/^(?!all$)(?!-)[^\0\r\n]+$/),
    destinationKey: id.optional(), platform: z.enum(['ios','android']).optional() }).strict(),
  'app.hotReload': appControl,
  'app.hotRestart': appControl,
  'app.stop': appControl,
  'session.open': z.object({ ...project, ...operation, target: target.optional(), options: options.optional() }).strict(),
  'session.acquire': z.object({ ...project, ...operation, target: target.optional(), options: options.optional() }).strict(),
  'session.list': z.object({ ...project, ...page }).strict(),
  'tdd.takeOver': z.object({ ...session, ...operation, generation:id }).strict(),
  'session.status': z.object(session).strict(),
  'session.detach': z.object(session).strict(),
  'session.close': z.object({ ...session, ...operation, keepAppAlive: z.boolean().optional() }).strict(),
  'session.reconnect': z.object({ ...session, ...operation }).strict(),
  'operation.get': z.object({ ...session, ...operation }).strict(),
  'operation.cancel': z.object({ ...session, ...operation, targetOperationId: id }).strict(),
  'task.start': z.object({ ...project, source: z.enum(['CLI', 'Studio', 'VS Code', 'Codex', 'Claude Code']).optional(), kind: z.enum(['explore', 'replay', 'recording', ...isolatedKinds]), requestKey: id, sessionId: id.optional(), input: z.record(z.unknown()) }).strict(),
  'task.list': z.object({ ...project, ...observation, ...page, sessionId: id.optional(), kind: id.optional(), state: id.optional() }).strict(),
  'task.snapshot': z.object({ ...task, ...observation, runId: id.optional() }).strict(),
  'task.subscribe': z.object({ ...task, ...observation, afterSeq: count.optional() }).strict(),
  'task.unsubscribe': z.object({ ...project, subscriptionId: id }).strict(),
  'tests.catalog': z.union([z.object({ ...project, pattern: id }).strict(),z.object({...project, patterns:z.array(id).min(1)}).strict(),
    z.object({...project,selection:z.object({testPattern:id.optional(),testName:id.optional()}).strict()}).strict()]),
  'recording.finish': control,
  'recording.update': z.object({ ...project, ...operation, recordingId: id, revision: id, patch: z.object({
    frame: z.object({ frameId: id, included: z.boolean() }).strict().optional(),
    checkpoints: z.array(z.record(z.unknown())).optional(), flow: z.object({ nodes: z.array(z.record(z.unknown())), edges: z.array(z.record(z.unknown())) }).passthrough().optional(),
    dartVerification: z.record(z.unknown()).optional(),
  }).strict().refine(value => Object.keys(value).length === 1) }).strict(),
  'recording.get': z.object({ ...project, recordingId: id }).strict(),
  'artifact.read': z.object({ ...project, artifactRef: id, offset: count, length: count.min(1).max(1048576) }).strict(),
  'task.claim': control, 'task.release': control, 'task.pause': control, 'task.resume': control, 'task.cancel': control,
};
export type Method = keyof typeof inputs;
export type Input<M extends Method> = z.infer<(typeof inputs)[M]>;
export const capabilities = Object.keys(inputs).filter(key => key !== 'server.hello');
export function parseInput<M extends Method>(method: M, params: unknown): Input<M> {
  if (!Object.hasOwn(inputs, method)) throw new RpcError('METHOD_NOT_FOUND');
  const result = inputs[method].safeParse(params);
  if (!result.success) throw new RpcError('INVALID_INPUT', 2);
  return result.data as Input<M>;
}
export function schemaV1() {
  return { $schema: 'http://json-schema.org/draft-07/schema#', oneOf: Object.entries(inputs).map(([method, params]) =>
    zodToJsonSchema(request.extend({ method: z.literal(method), params }), { $refStrategy: 'none' })) };
}

/** Count raw bytes across reads. Discard an unterminated frame on disconnect. */
export class FrameDecoder {
  private bytes = 0;
  private buffer = new Uint8Array(1024);
  private decoder = new TextDecoder('utf-8', { fatal: true });
  push(chunk: Uint8Array, consume: (line: string) => void) {
    for (let offset = 0; offset < chunk.length;) {
      const end = chunk.indexOf(10, offset);
      const part = chunk.subarray(offset, end < 0 ? chunk.length : end);
      const size = this.bytes + part.length;
      if (size > maxFrameBytes) throw new RpcError('FRAME_TOO_LARGE');
      if (size > this.buffer.length) {
        const buffer = new Uint8Array(Math.min(maxFrameBytes, size * 2));
        buffer.set(this.buffer);
        this.buffer = buffer;
      }
      this.buffer.set(part, this.bytes);
      this.bytes = size;
      if (end < 0) return;
      const line = this.decoder.decode(this.buffer.subarray(0, size));
      this.bytes = 0;
      consume(line);
      offset = end + 1;
    }
  }
}
