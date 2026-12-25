import { randomUUID, createHash } from 'node:crypto';
import { connectServer, openProject, type LocalClient } from '@fliwright/client';
import { resolveFliwrightProjectRoot, type RecordingCaptureResult } from '@fliwright/core';
import { connectSharedServer } from './client.js';
import type { Capture, RecordingInput, RecordingSnapshot } from '../RecordingStore.js';

type Snapshot = RecordingSnapshot & { controlEpoch: number; allowedActions: string[]; kind: string };
interface Chunk { offset: number; totalBytes: number; sha256: string; base64: string; eof: boolean }
export class SharedRecording {
  private revision?: string;
  private flowRef?: string;
  get revisionId() {return this.revision;}
  private constructor(private client: LocalClient, private projectHandle: string, public task: Snapshot) {}
  static async list(cwd: string, entry: string) {
    const { client } = (await connectServer(entry))!;
    try {
      const projectHandle = await openProject(client, resolveFliwrightProjectRoot(cwd), 'blackbox', ['observe'], 'List recordings');
      const tasks: Snapshot[] = [];
      let cursor: string | undefined;
      do {
        const page: {items: Snapshot[]; nextCursor?: string} = await client.call('task.list', { projectHandle, kind: 'recording', cursor });
        tasks.push(...page.items.filter(task => task.state === 'completed' || task.state === 'running'));
        cursor = page.nextCursor;
      } while (cursor);
      return tasks.reverse();
    } finally { client.close(); }
  }
  static async open(cwd: string, target: RecordingInput | string, entry?: string, sessionId?: string) {
    const { client } = (await (entry ? connectServer(entry) : connectSharedServer()))!;
    try {
      const projectHandle = await openProject(client, resolveFliwrightProjectRoot(cwd), 'blackbox', ['observe','execute','control','write'], 'Record app interactions');
      const task = typeof target === 'string' ? await client.call<Snapshot>('task.snapshot', { projectHandle, taskId: target }) :
        await client.call<Snapshot>('task.start', { projectHandle, kind: 'recording', sessionId, input: target, requestKey: randomUUID() }, 180000);
      if (task.kind !== 'recording') throw new Error('Expected a recording task.');
      return new SharedRecording(client, projectHandle, task);
    } catch (error) { client.close(); throw error; }
  }
  private get ref() { return { projectHandle: this.projectHandle, taskId: this.task.taskId, runId: this.task.runId }; }
  onDisconnect(listener: () => void) { this.client.once('disconnect', listener); }
  async watch(notify: (task: Snapshot) => void) {
    const update = (next: Snapshot) => {
      if (next.seq >= this.task.seq) { this.task = next; notify(next); }
    };
    this.client.on('task.event', () => void this.client.call<Snapshot>('task.snapshot', this.ref).then(update).catch(() => {}));
    update((await this.client.call<{ snapshot: Snapshot }>('task.subscribe', this.ref)).snapshot);
  }
  async stop(cancel = false, operationId: string = randomUUID()) {
    const task = await this.client.call<Snapshot>('task.snapshot', this.ref);
    if (['completed','failed','cancelled'].includes(task.state)) return this.task = task;
    const current = task.allowedActions.includes('task.claim') ? await this.client.call<Snapshot>('task.claim', {
      ...this.ref, expectedEpoch: task.controlEpoch, operationId: randomUUID(),
    }) : task;
    return this.task = await this.client.call<Snapshot>(cancel ? 'task.cancel' : 'recording.finish', {
      ...this.ref, expectedEpoch: current.controlEpoch, operationId,
    }, 90000);
  }
  async capture(): Promise<RecordingCaptureResult> {
    const { recording, artifactDirectory, selectors, revision, flowRef } = await this.client.call<Capture & { revision: string; flowRef?: string }>('recording.get', { projectHandle: this.projectHandle, recordingId: this.task.taskId });
    this.revision = revision;
    this.flowRef = flowRef;
    return { recording, artifactDirectory, selectors: new Map(selectors), stopReason: this.task.state === 'cancelled' ? 'cancelled' : 'requested' };
  }
  async verify(options: { scenario: string; sessionId?: string; vmUrl?: string; scenarioFingerprint?: string; contentFingerprint?: string;
      mode: 'script' | 'test'; testName?: string; homeRoute?: string; resetToHomeBeforeEach?: boolean }, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const { projectHandle, client } = this;
    const revision = this.revision;
    if (!revision) throw new Error('Load the recording before replay.');
    type Verification = Snapshot & { result?: import('../../RecordingReplay.js').RecordingReplayResult; error?: { code: string } };
    const {sessionId, ...settings} = options;
    let job = await client.call<Verification>('task.start', { projectHandle, sessionId, kind: 'recording.verify', requestKey: randomUUID(),
      input: { recordingId: this.task.taskId, revision, ...settings } });
    const ref = { projectHandle, taskId: job.taskId, runId: job.runId };
    while (!['completed', 'cancelled', 'failed', 'lost'].includes(job.state)) {
      if (signal?.aborted) {
        await client.call('task.cancel', { ...ref, expectedEpoch: job.controlEpoch, operationId: randomUUID() }).catch(() => {});
        signal.throwIfAborted();
      }
      await new Promise(resolve => setTimeout(resolve, 250));
      job = await client.call<Verification>('task.snapshot', ref);
    }
    if (job.state !== 'completed' || !job.result) throw new Error(job.error?.code ?? 'Verification unavailable');
    const current = await client.call<{revision: string}>('recording.get', { projectHandle, recordingId: this.task.taskId });
    if (current.revision !== revision) throw new Error('Recording changed during replay.');
    return job.result;
  }
  async update(patch: object) {
    const result = await this.client.call<{ revision: string; flowRef?: string }>('recording.update', {
      projectHandle: this.projectHandle, recordingId: this.task.taskId, operationId: randomUUID(), revision: this.revision, patch,
    });
    this.revision = result.revision;
    this.flowRef = result.flowRef;
  }
  async flow() {
    const artifactRef = this.flowRef ?? this.task.artifactRef;
    if (!artifactRef) throw new Error(this.task.reason ?? 'Flow unavailable');
    return readBytes(this.client, this.projectHandle, artifactRef);
  }
  close() { this.client.close(); }
}

export async function captureShared(cwd: string, input: RecordingInput, waitForStop: (signal: AbortSignal) => Promise<void>, signal?: AbortSignal, sessionId?: string) {
  signal?.throwIfAborted();
  const recording = await SharedRecording.open(cwd, input, undefined, sessionId);
  const waiter = new AbortController();
  const abort = () => waiter.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    let complete!: () => void;
    const terminal = new Promise<void>(resolve => { complete = resolve; });
    recording.onDisconnect(complete);
    await recording.watch(task => { if (['completed','failed','cancelled','lost'].includes(task.state)) complete(); });
    const cancelled = new Promise<void>(resolve => waiter.signal.addEventListener('abort', () => resolve(), { once: true }));
    if (!signal?.aborted) await Promise.race([terminal, cancelled, waitForStop(waiter.signal)]);
    await recording.stop(signal?.aborted);
    signal?.throwIfAborted();
    const result = await recording.capture();
    return { ...result, recordingId:recording.task.taskId, revision:recording.revisionId };
  } finally {
    waiter.abort();
    signal?.removeEventListener('abort', abort);
    recording.close();
  }
}

export async function readBytes(client: LocalClient, projectHandle: string, artifactRef: string) {
    const chunks: Buffer[] = [];
    let offset = 0;
    for (;;) {
      const chunk = await client.call<Chunk>('artifact.read', { projectHandle, artifactRef, offset, length: 1048576 });
      const bytes = Buffer.from(chunk.base64, 'base64');
      if (chunk.offset !== offset || (!chunk.eof && !bytes.length)) throw new Error('Invalid artifact chunk');
      chunks.push(bytes);
      offset += bytes.length;
      if (chunk.eof) {
        const flow = Buffer.concat(chunks);
        if (offset !== chunk.totalBytes || createHash('sha256').update(flow).digest('hex') !== chunk.sha256) throw new Error('Artifact digest mismatch');
        return flow;
      }
    }
}
