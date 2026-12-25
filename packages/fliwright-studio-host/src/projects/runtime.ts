import { ResourceAgent } from './resource-agent.js';
import { inventory, ResourceActions } from './resource-actions.js';
import { ProjectResources } from './resources.js';
import { createHash } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { appDiscoverCommand, controlRobot, watchRobot, planInput, planMapCommand, replayRobot, sourcePlanCommand, startRobot, type RobotSnapshot } from '@fliwright/cli/capabilities/robot';
import { normalizeVmServiceUrl, resolveFliwrightProjectRoot, runAppMap, type AppMapRequest } from '@fliwright/core';
import type { TaskEvent } from '../ipc/protocol.js';

export class Rejected extends Error {}

function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new Rejected('invalid-input');
  return value;
}

function selection(value: unknown) {
  if (!Array.isArray(value) || !value.length) throw new Rejected('invalid-input');
  return value.map(text);
}

function vmEndpoint(value: unknown) {
  const endpoint = normalizeVmServiceUrl(text(value));
  if (!endpoint) throw new Rejected('invalid-vm-url');
  return endpoint;
}

const controls = new Map<string, Parameters<typeof controlRobot>[0]>([
  ['task.snapshot', 'status'], ['task.pause', 'pause'], ['task.resume', 'resume'], ['task.cancel', 'stop'],
] as const);

const terminal = new Set(['completed', 'failed', 'cancelled', 'lost']);

/** A connection owns only a subscription. Session workers outlive Studio and its socket. */
export class ProjectRuntime {
  private agent = new ResourceAgent();
  private resources = new ProjectResources();
  private actions = new ResourceActions();
  private cwd = '';
  private projectId = '';
  private trusted = false;
  private subscription?: AbortController;
  private generation = 0;
  private closed = false;

  constructor(private readonly notify: (event: TaskEvent) => void) {}

  close() {
    this.closed = true;
    this.agent.close();
    this.actions.close();
    this.subscription?.abort();
    this.generation++;
  }

  private watch(snapshot: RobotSnapshot) {
    this.subscription?.abort();
    const generation = ++this.generation;
    if (this.closed || terminal.has(snapshot.state)) return;
    const { taskId, runId } = snapshot;
    const projectId = this.projectId;
    this.subscription = new AbortController();
    void watchRobot(this.cwd, snapshot, next => {
      if (generation !== this.generation) return;
      this.notify({ projectId, taskId, runId, seq: next.seq, state: next.state as TaskEvent['state'],
        kind: 'snapshot', artifactRef: next.attempts.at(-1)?.evidenceId });
    }, this.subscription.signal).catch(() => {
      if (generation === this.generation) this.notify({ projectId, taskId, runId, seq: snapshot.seq, state: snapshot.state as TaskEvent['state'], kind: 'resync' });
    });
  }

  async call(method: string, params: Record<string, unknown>, requestId: string): Promise<unknown> {
    if (method === 'project.open') {
      const path = text(params.path);
      if (!isAbsolute(path)) throw new Rejected('invalid-project');
      const cwd = await realpath(path);
      if (!(await stat(cwd)).isDirectory() || resolveFliwrightProjectRoot(cwd) !== cwd || (this.cwd && cwd !== this.cwd)) {
        throw new Rejected('select-project-root');
      }
      this.cwd = cwd;
      this.projectId = createHash('sha256').update(cwd).digest('hex');
      if (this.trusted !== (params.trusted === true)) {
        this.agent.close();
        this.resources = new ProjectResources();
        this.actions.close();
        this.actions = new ResourceActions();
      }
      this.trusted = params.trusted === true;
      if (!this.trusted) { this.subscription?.abort(); this.generation++; }
      return { projectId: this.projectId, trusted: this.trusted };
    }
    if (!this.cwd || params.projectId !== this.projectId) throw new Rejected('project-mismatch');
    const cwd = this.cwd;
    if (resolveFliwrightProjectRoot(cwd) !== cwd || await realpath(cwd) !== cwd) throw new Rejected('select-project-root');
    const signal = AbortSignal.timeout(method === 'explore.plan' ? 1800000 : ['task.start', 'task.replay'].includes(method) ? 210000 : 30000);
    const mode = method === 'map.refresh' ? 'blackbox' : params.mode ?? 'blackbox';
    if (mode !== 'whitebox' && mode !== 'blackbox') throw new Rejected('invalid-mode');
    if (mode === 'whitebox' && !this.trusted) throw new Rejected('trust-required');
    const access = { mode, trustProject: this.trusted } as const;
    const map = async (request: AppMapRequest) => {
      const result = await runAppMap(cwd, request, signal, access);
      if ('status' in result && result.status === 'blocked') throw new Rejected(result.reason);
      if ('status' in result && result.status === 'applied' && 'previewId' in result) return { status: result.status, previewId: result.previewId };
      return result;
    };
    switch (method) {
      case 'resources.list': return this.resources.list(cwd, this.trusted);
      case 'resources.read': return this.resources.document(cwd, text(params.path));
      case 'map.coverage': return map({ command: 'coverage', buildId: params.buildId === undefined ? undefined : text(params.buildId),
        scenarios: params.scenarios === undefined ? undefined : selection(params.scenarios),
        surface: params.surface === undefined ? undefined : text(params.surface), target: params.target === undefined ? undefined : text(params.target) });
      case 'map.evidence': return map({ command: 'evidence', evidenceId: text(params.evidenceId) });
      case 'map.snapshot': return map({ command: 'snapshot' });
      case 'map.changes': return map({ command: 'changes' });
      case 'map.history': return map({ command: 'history', surface: text(params.surface) });
      case 'map.diff': return map({ command: 'diff' });
    }
    if (!this.trusted && method !== 'task.snapshot') throw new Rejected('trust-required');
    switch (method) {
      case 'devices.list': return inventory(cwd, signal);
      case 'resources.agent': return this.agent.request(cwd, this.resources, params);
      case 'resources.action': return this.actions.perform(cwd, params, this.resources);
      case 'explore.plan': {
        const input = planInput.strict().parse({ ...access, agent: params.agent, shareSource: params.shareSource, review: params.review });
        return sourcePlanCommand(input, { cwd, signal });
      }
      case 'map.plan': return planMapCommand({ ...access, planId: text(params.planId) }, { cwd, signal });
      case 'tests.catalog': {
        const { collectTestCases } = await import('@fliwright/cli/run');
        return { files: await collectTestCases({ cwd, patterns: [text(params.pattern)], signal }) };
      }
      case 'map.preview': return map({ command: 'preview', contextKey: text(params.contextKey), selection: selection(params.selection),
        confirmRetirement: params.confirmRetirement === true });
      case 'map.apply': return map({ command: 'approve', previewId: text(params.previewId), approved: params.approved === true });
      case 'map.discard': return map({ command: 'discard', contextKey: text(params.contextKey), selection: selection(params.selection) });
      case 'map.refresh': {
        if (params.mode !== 'blackbox') throw new Rejected('blackbox-required');
        const { overlay } = await appDiscoverCommand({ cwd, signal, mode: 'blackbox', vmUrl: vmEndpoint(params.vmUrl) });
        return { newPendingCount: overlay.newPendingCount };
      }
    }
    const context = { cwd, signal, requestId, session: params.sessionId === undefined ? undefined : text(params.sessionId) };
    let result: RobotSnapshot;
    if (method === 'task.start' || method === 'task.replay') {
      if (!params.input || typeof params.input !== 'object' || !('requestKey' in params.input) ||
          typeof params.input.requestKey !== 'string' || !params.input.requestKey.trim()) throw new Rejected('request-key-required');
      const input = 'mode' in params.input && params.input.mode === 'whitebox' ? { ...params.input, trustProject: true } : params.input;
      const submit = method === 'task.replay' ? replayRobot : startRobot;
      result = await submit('vmUrl' in input ? { ...input, vmUrl: vmEndpoint(input.vmUrl) } : input, context);
    } else {
      const command = controls.get(method);
      if (!command) throw new Rejected('method-not-found');
      const id = text(params.taskId);
      // PF04 assigns one immutable run per task. Do not direct a stale control at another run.
      if (command !== 'status' && (params.runId !== id || !context.session)) throw new Rejected('run-mismatch');
      result = await controlRobot(command, id, context, access);
    }
    this.watch(result);
    return { ...result, projectId: this.projectId };
  }
}
