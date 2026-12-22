import { acquireSession } from './sessions.js';
import { randomUUID } from 'node:crypto';
import { buildFlowFromRecording, parseDartVerificationEvidence, type FliwrightFlowDocument } from '@fliwright/core';
import { join } from 'node:path';
import { mkdir, readdir } from 'node:fs/promises';
import type { Project } from '@fliwright/server';
import { alive } from '@fliwright/server';
import { RpcError, type Input } from '@fliwright/protocol';
import { CliError } from '../../CommandRegistry.js';
import { readSession, sessionRequest } from '../client.js';
import { digest, load, publication, recordingInput, save, type Capture, type RecordingSnapshot } from '../RecordingStore.js';
import type { Authority, ControlRequest } from '../TaskControl.js';

interface Entry {
  taskId: string; sessionId: string; generation: string; pid: number; directory: string;
  signature: string; created: number; kind: 'recording';
}
function location(root: string, project: Project) {
  return join(root, 'recordings', digest(JSON.stringify([project.projectId, project.mode, project.runtimeRoot])));
}
export async function recordings(root: string, project: Project) {
  const path = location(root, project);
  const names = await readdir(path).catch(() => [] as string[]);
  const entries: Entry[] = [];
  for (const name of names) {
    if (!/^[a-f0-9]{64}$/.test(name)) continue;
    const entry = await load<Entry>(join(path, name, 'entry.json')).catch(() => undefined);
    if (entry?.taskId === name && entry.directory === join(path, name)) entries.push(entry);
  }
  return entries;
}
const starts = new Map<string, Promise<Entry>>();
export async function startRecording(root: string, project: Project, params: Input<'task.start'>, authority: Authority, signal: AbortSignal) {
  const input = recordingInput.parse(params.input);
  if (params.sessionId && input.vmUrl) throw new RpcError('INVALID_INPUT', 2);
  const taskId = digest(JSON.stringify([location(root, project), params.requestKey]));
  const signature = digest(JSON.stringify([params.sessionId, input]));
  const directory = join(location(root, project), taskId);
  const create = async (): Promise<Entry> => {
    const path = join(directory, 'entry.json');
    const existing = await load<Entry>(path).catch((err) => { if (err.code !== 'ENOENT') throw new RpcError('OUTCOME_UNKNOWN'); });
    if (existing) return existing;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const sessionId = params.sessionId ?? (await acquireSession(project, { vmUrl: input.vmUrl }, {}, signal)).sessionId;
    const { generation, pid } = await readSession(project.cwd, sessionId);
    const entry: Entry = { directory, taskId, sessionId, generation, pid, signature, created: Date.now(), kind: 'recording' };
    await save(path, entry);
    const control = { ...authority, runId: taskId, method: 'task.snapshot' };
    await sessionRequest(project.cwd, sessionId, { type: 'recording', directory, taskId, signature, input, authority, control }, signal);
    return entry;
  };
  if (!starts.has(taskId)) starts.set(taskId, create().finally(() => starts.delete(taskId)));
  const entry = await starts.get(taskId)!;
  if (entry.signature !== signature) throw new RpcError('REQUEST_CONFLICT');
  return entry;
}
export async function recordingControl(project: Project, entry: Pick<Entry,'sessionId'|'generation'|'pid'>, directory: string, control: ControlRequest) {
  const { method, runId: taskId, operationId, expectedEpoch } = control;
  try {
    const worker = await readSession(project.cwd, entry.sessionId);
    if (worker.generation !== entry.generation) throw new RpcError('SESSION_VERSION_MISMATCH');
    const result = await sessionRequest(project.cwd, entry.sessionId, { type: 'recording', command: 'status', taskId, control }, AbortSignal.timeout(60000)) as RecordingSnapshot;
    if (result.state === 'completed') {
      const manifest = await publication(directory, taskId);
      if (manifest.result.artifactRef !== result.artifactRef || (method === 'recording.finish' && manifest.operationId !== operationId)) {
        throw new RpcError('OUTCOME_UNKNOWN');
      }
    }
    return { ...result, kind: 'recording' };
  } catch (error) {
    if (!(error instanceof CliError) || !['SESSION_UNAVAILABLE','SESSION_DISCONNECTED','TASK_UNAVAILABLE'].includes(error.code)) throw error;
  }
  const journalPath = join(directory, `${taskId}.control.json`);
  type Receipt = { signature: string; result?: RecordingSnapshot };
  const journal = await load<{ epoch: number; receipts: [string, Receipt][] }>(journalPath).catch(() => undefined);
  const snapshot = await load<RecordingSnapshot>(join(directory, 'snapshot.json')).catch(() => undefined);
  if (!journal || !snapshot) throw new RpcError('OUTCOME_UNKNOWN');
  const receipt = journal.receipts.find(([id]) => id === operationId)?.[1];
  if (receipt && receipt.signature !== JSON.stringify([method, taskId, expectedEpoch])) throw new RpcError('REQUEST_CONFLICT');
  const view = (value: RecordingSnapshot) => ({ ...value, kind: 'recording', controlEpoch: journal.epoch, seq: value.seq + journal.epoch - 1, allowedActions: [] });
  if (snapshot.state === 'completed' || (receipt && method === 'recording.finish' && !receipt.result) || snapshot.state === 'stopping') {
    const manifest = await publication(directory, taskId).catch(() => undefined);
    if (manifest && method === 'task.snapshot') return view(manifest.result);
    if (manifest && receipt && method === 'recording.finish' && manifest.operationId === operationId) {
      if (!receipt.result && !alive(entry.pid)) {
        receipt.result = view(manifest.result);
        await save(journalPath, journal);
      }
      return receipt.result ? { ...receipt.result, kind: 'recording' } : view(manifest.result);
    }
    if (snapshot.state === 'completed' && !manifest) throw new RpcError('OUTCOME_UNKNOWN');
  }
  if (receipt?.result) return { ...receipt.result, kind: 'recording', allowedActions: [] };
  if (method !== 'task.snapshot') throw new RpcError('OUTCOME_UNKNOWN');
  if (['failed','cancelled'].includes(snapshot.state)) return view(snapshot);
  return view({ ...snapshot, state: alive(entry.pid) ? 'recovering' : 'lost', leaseState: snapshot.leaseState === 'released' ? 'released' : 'unknown', reason: 'session-unavailable' });
}
export async function readArtifact(entries: Entry[], input: Input<'artifact.read'>) {
  for (const { directory, taskId } of entries) {
    const stored = await load<{ result: RecordingSnapshot }>(join(directory, 'published','manifest.json')).catch(() => undefined);
    if (!stored) continue;
    let bytes: Buffer;
    let sha256: string;
    if (stored.result.artifactRef === input.artifactRef) {
      ({ bytes, sha256 } = await publication(directory, taskId));
    } else {
      const review = await load<Review>(join(directory, 'review.json')).catch(() => undefined);
      const receipt = review?.receipts.find(item => item.flowRef === input.artifactRef && item.sha256);
      if (!receipt?.sha256) continue;
      const flow = await load<FliwrightFlowDocument>(join(directory, receipt.sha256 + '.flow.json'));
      bytes = Buffer.from(JSON.stringify(flow, null, 2));
      sha256 = digest(bytes);
      if (sha256 !== receipt.sha256) throw new RpcError('ARTIFACT_UNAVAILABLE');
    }
    const { offset, length } = input;
    if (offset > bytes.length) throw new RpcError('INVALID_INPUT', 2);
    return { offset, totalBytes: bytes.length, sha256, eof: offset + length >= bytes.length, base64: bytes.subarray(offset, offset + length).toString('base64') };
  }
  throw new RpcError('ARTIFACT_UNAVAILABLE');
}
export async function getRecording(entries: Entry[], recordingId: string) {
  const entry = entries.find(item => item.taskId === recordingId);
  if (!entry) throw new RpcError('TASK_UNAVAILABLE');
  const data = await load<Capture>(join(entry.directory, 'capture.json')).catch(() => undefined);
  if (!data) throw new RpcError('ACTION_UNAVAILABLE');
  const review = await load<Review>(join(entry.directory, 'review.json')).catch(error => {
    if (error.code !== 'ENOENT') throw new RpcError('OUTCOME_UNKNOWN');
  });
  if (review) return review.value;
  const published = data.recording.status === 'captured' ? await publication(entry.directory, recordingId).catch(() => undefined) : undefined;
  return { ...data, frames: data.recording.frames, revision: digest(JSON.stringify(data)), flowRef: published?.result.artifactRef };
}

type Patch = Input<'recording.update'>['patch'];
interface Review {
  value: Capture & Omit<Patch, 'frame'> & { revision: string; flowRef?: string; frames: Capture['recording']['frames'] };
  receipts: Array<{ operationId: string; signature: string; revision: string; flowRef?: string; sha256?: string }>;
}
const edits = new Map<string, Promise<unknown>>();
export async function updateRecording(entries: Entry[], input: Input<'recording.update'>) {
  const { recordingId, revision, operationId, patch } = input;
  const entry = entries.find(item => item.taskId === recordingId);
  if (!entry) throw new RpcError('TASK_UNAVAILABLE');
  const { directory } = entry;
  const apply = async () => {
    const path = join(directory, 'review.json');
    const current = await getRecording(entries, recordingId);
    const receipts = (await load<Review>(path).catch(() => undefined))?.receipts ?? [];
    const signature = digest(JSON.stringify([revision, patch]));
    const previous = receipts.find(item => item.operationId === operationId);
    if (previous) {
      if (previous.signature !== signature) throw new RpcError('REQUEST_CONFLICT');
      return { revision: previous.revision, flowRef: previous.flowRef };
    }
    if (current.revision !== revision) throw new RpcError('REVISION_CONFLICT');
    const { frame, ...changes } = patch;
    const value: Review['value'] = { ...current, ...changes, revision: digest(JSON.stringify([signature, operationId])) };
    if (changes.dartVerification) parseDartVerificationEvidence(changes.dartVerification);
    if (frame) {
      const target = value.recording.frames.find(item => item.id === frame.frameId);
      const op = target?.operationIndex == null ? undefined : value.recording.operations[target.operationIndex];
      if (!target || !op) throw new RpcError('INVALID_INPUT', 2);
      op.status = frame.included ? 'included' : 'ignored';
      op.ignoreReason = frame.included ? undefined : op.ignoreReason ?? 'noEffect';
      op.confidence = frame.included ? Math.max(op.confidence ?? 0.7, 0.7) : Math.min(op.confidence ?? 0.25, 0.25);
      Object.assign(target, { operationStatus: op.status, confidence: op.confidence, ignoreReason: op.ignoreReason });
      value.frames = value.recording.frames;
    }
    let sha256: string | undefined;
    if (frame || changes.flow) {
      const original = await publication(directory, recordingId);
      const source = JSON.parse(original.bytes.toString('utf8')) as FliwrightFlowDocument;
      const flow = changes.flow ?? buildFlowFromRecording({ recordingId, frames: value.recording.frames,
        operations: value.recording.operations, testName: source.source?.testName ?? source.title });
      sha256 = digest(JSON.stringify(flow, null, 2));
      await save(join(directory, sha256 + '.flow.json'), flow);
      value.flowRef = randomUUID();
      delete value.flow;
    }
    if (frame || changes.checkpoints) delete value.dartVerification;
    const result = { revision: value.revision, flowRef: value.flowRef };
    await save(path, { value, receipts: [...receipts, { ...result, operationId, signature, sha256 }] });
    return result;
  };
  const pending = (edits.get(directory) ?? Promise.resolve()).then(apply, apply);
  edits.set(directory, pending);
  try { return await pending; }
  finally { if (edits.get(directory) === pending) edits.delete(directory); }
}
