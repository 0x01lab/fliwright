import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildFlowFromRecording, toProjectFlowDocument, type RecordingResult, type ResolvedSelector } from '@fliwright/core';
import { z } from 'zod';
import { CliError } from '../CommandRegistry.js';

export const recordingInput = z.object({
  vmUrl: z.string().min(1).optional(), captureScreenshots: z.boolean().optional(), filterNoise: z.boolean().optional(),
  testName: z.string().optional(), durationMs: z.number().int().min(0).max(3600000).optional(),
  maxBytes: z.number().int().positive().max(512 * 1024 * 1024).optional(),
}).strict();
export type RecordingInput = z.infer<typeof recordingInput>;
export interface Capture {
  recording: RecordingResult;
  selectors: [number, ResolvedSelector][];
  artifactDirectory?: string;
}
export interface RecordingSnapshot {
  taskId: string; runId: string; sessionId: string; seq: number; state: string;
  operationCount: number; rawEventCount: number; leaseState: string; completeness: string;
  reason?: string; artifactRef?: string; lastOperation?: string;
}
export function digest(value: string | Buffer) { return createHash('sha256').update(value).digest('hex'); }
export async function save(path: string, data: unknown) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(data), { mode: 0o600, flush: true });
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}
export async function load<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}
export async function publish(directory: string, cwd: string, snapshot: RecordingSnapshot, operationId: string, capture: Capture, testName: string) {
  const { taskId, runId } = snapshot;
  const { frames, operations } = capture.recording;
  const flow = buildFlowFromRecording({ frames, operations, recordingId: taskId, testName });
  const bytes = JSON.stringify(toProjectFlowDocument(flow, cwd), null, 2);
  const temp = join(directory, `.publish-${randomUUID()}`);
  await mkdir(temp, { mode: 0o700 });
  await writeFile(join(temp, 'recording.flow.json'), bytes, { mode: 0o600, flush: true });
  const result = { ...snapshot, state: 'completed', completeness: 'complete', artifactRef: randomUUID(), seq: snapshot.seq + 1 };
  const intent = await readFile(join(directory, 'intent.json'));
  await save(join(temp, 'manifest.json'), { taskId, runId, operationId, sha256: digest(bytes), result,
    captureDigest: digest(JSON.stringify(capture)), intentDigest: digest(intent) });
  await rename(temp, join(directory, 'published'));
  return result;
}
export async function publication(directory: string, taskId: string) {
  const path = join(directory, 'published');
  try {
    const manifest = await load<{ taskId: string; runId: string; operationId: string; captureDigest: string; intentDigest: string; sha256: string; result: RecordingSnapshot }>(join(path, 'manifest.json'));
    const [bytes, evidence, intentBytes, entry] = await Promise.all([
      readFile(join(path, 'recording.flow.json')), readFile(join(directory, 'capture.json')),
      readFile(join(directory, 'intent.json')), load<{ signature: string; taskId: string; sessionId: string }>(join(directory, 'entry.json')),
    ]);
    const intent = JSON.parse(intentBytes.toString());
    const { result } = manifest;
    if (entry.taskId === taskId && entry.sessionId === result.sessionId && entry.signature === intent.signature &&
      intent.taskId === taskId && intent.reason === 'finish' && intent.operationId === manifest.operationId &&
      manifest.taskId === taskId && manifest.runId === taskId && result.taskId === taskId && result.runId === taskId &&
      result.state === 'completed' && result.completeness === 'complete' && result.artifactRef &&
      digest(bytes) === manifest.sha256 && digest(evidence) === manifest.captureDigest && digest(intentBytes) === manifest.intentDigest) {
      return { ...manifest, bytes };
    }
  } catch { /* Never infer successful publication from a partial file. */ }
  throw new CliError('OUTCOME_UNKNOWN', 'Cannot verify the published Flow.', 4);
}
