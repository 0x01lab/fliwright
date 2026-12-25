import { resolveFliwrightRuntimeRoot } from '@fliwright/core';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { TddLoopSnapshot } from './TddLoopViewModel.js';

/** Default status file location, relative to the machine-local project partition. */
export const DEFAULT_TDD_STATUS_RELATIVE_PATH = path.join('runtime', 'tdd-status.json');

/**
 * Read-only source of TDD Loop snapshots. Implementations MUST NOT drive the app — only read.
 * FileTddLoopStatusSource is only for offline snapshots.
 */
export interface TddLoopStatusSource {
  release?(): void;
  takeOver?(): Promise<void>;
  dispose?(): void;
  /** Returns the latest snapshot, or `undefined` when none is available. Never throws. */
  read(): Promise<TddLoopSnapshot | undefined>;
}

/**
 * File-backed read-only source. Reads (and tolerates the absence of) the JSON snapshot written by
 * an external party at `~/.fliwright/<project-path>/runtime/tdd-status.json` by default.
 */
export class FileTddLoopStatusSource implements TddLoopStatusSource {
  private readonly filePath: string;

  constructor(
    workspaceRoot: string | undefined,
    private readonly relativePath: string = DEFAULT_TDD_STATUS_RELATIVE_PATH,
  ) {
    this.filePath = workspaceRoot ? path.join(resolveFliwrightRuntimeRoot({ projectRoot: workspaceRoot }), relativePath) : '';
  }

  async read(): Promise<TddLoopSnapshot | undefined> {
    if (!this.filePath) return undefined;
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, 'utf8');
    } catch {
      // Missing or unreadable file → no snapshot yet (panel renders a placeholder).
      return undefined;
    }
    try {
      return normalizeSnapshot(JSON.parse(raw));
    } catch {
      return undefined;
    }
  }
}

/**
 * Coerce an unknown parsed object into a {@link TddLoopSnapshot}, defaulting unknown fields.
 * Exported for tests. Never throws; a structurally unusable payload yields `undefined`.
 */
export function normalizeSnapshot(input: unknown): TddLoopSnapshot | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const obj = input as Record<string, unknown>;

  // Require the minimal truthy-ish connected flag to be present; otherwise treat as no snapshot.
  if (typeof obj.connected !== 'boolean') return undefined;

  const daemonStatus = obj.daemonStatus === 'running' || obj.daemonStatus === 'stopped' || obj.daemonStatus === 'unknown'
    ? obj.daemonStatus
    : 'unknown';

  const launchMode = obj.launchMode === 'start' || obj.launchMode === 'attach' ? obj.launchMode : 'attach';

  const fixtureDriverSharing = obj.fixtureDriverSharing === 'in-process-provider' || obj.fixtureDriverSharing === 'vm-service-url'
    ? obj.fixtureDriverSharing
    : 'vm-service-url';

  const focusedTest = normalizeFocusedTest(obj.focusedTest);
  const lastResult = normalizeLastResult(obj.lastResult);

  return {
    connected: obj.connected,
    daemonStatus,
    appId: typeof obj.appId === 'string' ? obj.appId : undefined,
    supportsRestart: Boolean(obj.supportsRestart),
    launchMode,
    restartCapable: Boolean(obj.restartCapable),
    driverConnections: Number.isFinite(obj.driverConnections as number) ? (obj.driverConnections as number) : 0,
    fixtureDriverSharing,
    notes: Array.isArray(obj.notes) ? obj.notes.filter((n): n is string => typeof n === 'string') : [],
    focusedTest,
    lastResult,
    baselineVersion: Number.isFinite(obj.baselineVersion as number) ? (obj.baselineVersion as number) : 0,
    unsupportedState: Array.isArray(obj.unsupportedState)
      ? obj.unsupportedState.filter((s): s is string => typeof s === 'string')
      : [],
    updatedAtMs: Number.isFinite(obj.updatedAtMs as number) ? (obj.updatedAtMs as number) : undefined,
  };
}

function normalizeFocusedTest(input: unknown): TddLoopSnapshot['focusedTest'] | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const obj = input as Record<string, unknown>;
  if (typeof obj.file !== 'string') return undefined;
  return {
    file: obj.file,
    testName: typeof obj.testName === 'string' ? obj.testName : undefined,
  };
}

function normalizeLastResult(input: unknown): TddLoopSnapshot['lastResult'] | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const obj = input as Record<string, unknown>;
  if (obj.status !== 'red' && obj.status !== 'green') return undefined;
  if (typeof obj.file !== 'string') return undefined;
  const lastSync = obj.lastSync === 'reload' || obj.lastSync === 'restart' || obj.lastSync === 'none'
    ? obj.lastSync
    : 'none';
  const failure = obj.failure && typeof obj.failure === 'object'
    ? { message: typeof (obj.failure as Record<string, unknown>).message === 'string'
        ? (obj.failure as Record<string, unknown>).message as string
        : undefined }
    : undefined;
  return {
    status: obj.status,
    testName: typeof obj.testName === 'string' ? obj.testName : undefined,
    file: obj.file,
    durationMs: Number.isFinite(obj.durationMs as number) ? (obj.durationMs as number) : 0,
    lastSync,
    baselineVersion: Number.isFinite(obj.baselineVersion as number) ? (obj.baselineVersion as number) : 0,
    failure,
    unsupportedState: Array.isArray(obj.unsupportedState)
      ? obj.unsupportedState.filter((s): s is string => typeof s === 'string')
      : [],
  };
}
