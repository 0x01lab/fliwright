import { randomUUID } from 'node:crypto';
import { readdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { CliError } from '../CommandRegistry.js';
import type { ConnectionHost } from './ConnectionHost.js';
import { TaskControl, type Authority } from './TaskControl.js';
import { publish, save, type Capture, type RecordingInput, type RecordingSnapshot } from './RecordingStore.js';

async function storage(directory: string) {
  let bytes = 0;
  for (const file of await readdir(directory, { recursive: true })) {
    if (file.endsWith('.tmp') || file.endsWith('.control.json')) continue;
    const info = await lstat(join(directory, file)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (info?.isFile()) bytes += info.size;
  }
  return bytes;
}

class RecordingTask {
  private value: RecordingSnapshot;
  private resolveStop!: (reason: string) => void;
  private stopped = new Promise<string>(resolve => { this.resolveStop = resolve; });
  private work?: Promise<void>;
  private intent?: string;
  private stopId = '';
  private timer?: NodeJS.Timeout;
  readonly controls: TaskControl;
  constructor(readonly directory: string, taskId: string, sessionId: string, private cwd: string, private authority: Authority) {
    this.value = { taskId, runId: taskId, sessionId, seq: 0, state: 'starting', leaseState: 'pending', completeness: 'partial', operationCount: 0, rawEventCount: 0 };
    this.controls = new TaskControl(this, authority, directory);
  }
  snapshot() { return { ...this.value }; }
  private persist() { return save(join(this.directory, 'snapshot.json'), this.value); }
  private stop(reason: string, operationId: string = randomUUID()) {
    if (!this.intent) {
      this.intent = reason;
      this.stopId = operationId;
      this.resolveStop(reason);
    }
    return this.work!;
  }
  finish(operationId: string) { return this.stop('finish', operationId); }
  control(_action: string, operationId?: string) { return this.stop(operationId ? 'cancelled' : 'revoked', operationId); }
  async start(host: ConnectionHost, input: RecordingInput, signature: string) {
    await this.controls.persist();
    await this.persist();
    let ready!: () => void;
    const started = new Promise<void>(resolve => { ready = resolve; });
    const controller = new AbortController();
    const acquiring = setTimeout(() => controller.abort(new CliError('RESOURCE_BUSY', 'Endpoint unavailable.', 4)), 10000);
    let capture: Capture | undefined;
    const current = this.value;
    this.work = host.runLeased(controller.signal, async (driver, owned) => {
      clearTimeout(acquiring);
      current.leaseState = 'held';
      const recorder = driver.recorder;
      const progress = () => {
        current.operationCount = recorder.getOperations().length;
        current.rawEventCount = recorder.getRawEventCount();
        current.seq++;
      };
      await recorder.start({ artifactDirectory: this.directory, captureScreenshots: input.captureScreenshots ?? true,
        filterNoise: input.filterNoise ?? true, onOperation: op => { current.lastOperation = op.kind; progress(); }, onFrame: progress });
      current.state = 'running';
      current.seq++;
      const deadline = Math.min(Date.parse(this.authority.expiresAt), Date.now() + 3600000);
      const storageFailure = (error: NodeJS.ErrnoException) => this.resolveStop(error.code === 'ENOSPC' ? 'disk-full' : 'storage-error');
      const check = async () => {
        if (!await owned()) return this.resolveStop('lease-lost');
        if (await storage(this.directory) > (input.maxBytes ?? 512 * 1024 * 1024)) return this.resolveStop('storage-limit');
        try { await driver.sendRequest('ext.fliwright.handshake', { protocolVersion: '2' }); }
        catch { return this.resolveStop('device-disconnected'); }
        if (!this.intent && current.state === 'running') this.timer = setTimeout(() => void check().catch(storageFailure), 2000);
      };
      const timeout = setTimeout(() => this.resolveStop('timeout'), Math.max(0, deadline - Date.now()));
      const duration = input.durationMs === undefined ? undefined : setTimeout(() => this.resolveStop('finish'), input.durationMs);
      this.timer = setTimeout(() => void check().catch(storageFailure), 1000);
      try {
        await this.persist();
        ready();
        this.intent = await this.stopped;
        this.stopId ||= randomUUID();
        current.state = 'stopping';
        current.seq++;
        await save(join(this.directory, 'intent.json'), { taskId: current.taskId, operationId: this.stopId, signature, reason: this.intent });
        await this.persist();
      } finally {
        clearTimeout(this.timer); clearTimeout(duration); clearTimeout(timeout);
        const recording = await recorder.stop({ testName: input.testName });
        progress();
        capture = { recording, selectors: [...recorder.getSelectors()], artifactDirectory: recorder.getArtifactDirectory() };
      }
    }).then(async () => {
      current.leaseState = 'released';
      await this.persist();
      const data = capture!;
      await save(join(this.directory, 'capture.json'), data);
      if (await storage(this.directory) > (input.maxBytes ?? 512 * 1024 * 1024)) this.intent = 'storage-limit';
      if (this.intent === 'finish' && data.recording.status === 'captured') {
        this.value = await publish(this.directory, this.cwd, current, this.stopId, data, input.testName ?? 'Recording');
      } else {
        current.state = ['cancelled','revoked'].includes(this.intent!) ? 'cancelled' : 'failed';
        current.reason = this.intent === 'finish' ? `capture-${data.recording.status}` : this.intent;
        current.seq++;
      }
      await this.persist();
    }).catch(async error => {
      if (this.value.state === 'completed') return;
      current.state = 'failed'; current.seq++;
      current.reason = error.code === 'ENOSPC' ? 'disk-full' : error.code ?? 'recording-failed';
      if (current.leaseState !== 'released') current.leaseState = current.leaseState === 'pending' ? 'none' : 'unknown';
      await this.persist().catch(() => {});
      if (!capture) throw error;
    }).finally(() => clearTimeout(acquiring));
    await Promise.race([started, this.work]);
  }
}

export class RecordingHost {
  private tasks = new Map<string, RecordingTask>();
  constructor(private host: ConnectionHost, private cwd: string, private sessionId: string) {}
  get activeTaskIds() { return [...this.tasks].filter(([, task]) => ['starting','running','stopping'].includes(task.snapshot().state)).map(([id]) => id); }
  async close() { await Promise.allSettled(this.activeTaskIds.map(id => this.tasks.get(id)!.control('stop'))); }
  async request(message: Record<string, any>) {
    const { taskId, control, input, directory, authority } = message;
    let task = this.tasks.get(taskId);
    if (input && !task) {
      if (this.activeTaskIds.length) throw new CliError('RESOURCE_BUSY', 'Recording active.', 4);
      task = new RecordingTask(directory, taskId, this.sessionId, this.cwd, authority);
      this.tasks.set(taskId, task);
      try { await task.start(this.host, input, message.signature); }
      catch (error) { this.tasks.delete(taskId); throw error; }
    }
    if (!task) throw new CliError('TASK_UNAVAILABLE', 'Unknown recording.', 4);
    return task.controls.request(control);
  }
}
