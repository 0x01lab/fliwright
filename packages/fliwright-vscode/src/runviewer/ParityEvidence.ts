import * as vscode from 'vscode';
import { resolveRecordingArtifact, type ParityReport, type ParityStatus } from '@fliwright/core';

const FILE = 'parity-report.json';
const statuses: ReadonlySet<string> = new Set<ParityStatus>(['PASS', 'MISMATCH', 'INCONCLUSIVE', 'ERROR', 'CANCELLED']);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function status(value: unknown): value is ParityStatus {
  return typeof value === 'string' && statuses.has(value);
}

function safeFile(directory: vscode.Uri, path: string): boolean {
  if (directory.scheme !== 'file') return false;
  try {
    resolveRecordingArtifact(directory.fsPath, path);
    return true;
  } catch {
    return false;
  }
}

export async function loadParityEvidence(directory: vscode.Uri): Promise<ParityReport | undefined> {
  if (!safeFile(directory, FILE)) return;
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(directory, FILE));
    const report: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
    if (!record(report) || report.schemaVersion !== 1 || !status(report.status)
      || typeof report.attemptId !== 'string' || typeof report.caseId !== 'string'
      || !record(report.targets) || !record(report.cleanup)
      || !Array.isArray(report.checkpoints) || !Array.isArray(report.artifacts)) return;
    if (!report.checkpoints.every(checkpoint => record(checkpoint) && typeof checkpoint.checkpointId === 'string'
      && record(checkpoint.inputs) && Array.isArray(checkpoint.fields)
      && checkpoint.fields.every(field => record(field) && typeof field.fieldId === 'string'
        && status(field.status) && record(field.observations) && record(field.normalized)))) return;

    const result = await readAttemptIdentity(directory);
    if (result && ['runId', 'testId', 'attemptId'].some(key =>
      typeof result[key] === 'string' && result[key] !== report[key])) return;

    const artifacts = report.artifacts.filter(artifact => record(artifact)
      && (artifact.role === 'reference' || artifact.role === 'candidate')
      && typeof artifact.checkpointId === 'string' && typeof artifact.path === 'string'
      && safeFile(directory, artifact.path));
    const readiness = Array.isArray(report.readiness)
      ? report.readiness.filter(entry => record(entry) && (entry.role === 'reference' || entry.role === 'candidate')
        && typeof entry.phase === 'string' && typeof entry.status === 'string'
        && typeof entry.startedAt === 'number' && typeof entry.finishedAt === 'number'
        && typeof entry.attempts === 'number')
      : [];
    return { ...report, artifacts, readiness } as unknown as ParityReport;
  } catch {
    return undefined;
  }
}

async function readAttemptIdentity(directory: vscode.Uri): Promise<Record<string, unknown> | undefined> {
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(directory, 'result.json'));
    const result: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
    if (record(result)) return result;
  } catch {
    return undefined;
  }
}
