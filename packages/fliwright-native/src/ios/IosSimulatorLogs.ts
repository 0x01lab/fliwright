import { execFile } from 'node:child_process';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const appLogTimeoutMs = 12_000;
const outputLimit = 256 * 1024;
const hostScanLimit = 8 * 1024 * 1024;
const simulatorLog = 'CoreSimulator.log';

export interface IosSimulatorLogRequest {
  deviceId: string;
  startedAt: Date;
  endedAt: Date;
  appProcess?: string;
}

export interface IosSimulatorLog {
  source: string;
  stdout?: string;
  stderr?: string;
  error?: string;
}

/** Read recent host lifecycle entries and on-device App logs for one simulator. */
export async function* collectIosSimulatorLogs(request: IosSimulatorLogRequest): AsyncGenerator<IosSimulatorLog> {
  if (process.platform !== 'darwin') {
    yield { source: 'iOS Simulator', error: 'Requires macOS.' };
    return;
  }
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(request.deviceId)) {
    yield { source: 'iOS Simulator', error: 'Invalid simulator UDID.' };
    return;
  }
  const app = request.appProcess ? readAppLog(request, request.appProcess) : undefined;
  yield await readCoreSimulatorLog(request);
  if (app) yield await app;
}

async function readCoreSimulatorLog(request: IosSimulatorLogRequest): Promise<IosSimulatorLog> {
  try {
    const file = await open(join(homedir(), 'Library', 'Logs', 'CoreSimulator', simulatorLog), 'r');
    try {
      const { size } = await file.stat();
      const offset = Math.max(0, size - hostScanLimit);
      const buffer = Buffer.alloc(size - offset);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
      const text = buffer.subarray(0, bytesRead).toString('utf8');
      const lines = (offset ? text.slice(text.indexOf('\n') + 1) : text).split('\n');
      const id = request.deviceId.toLowerCase();
      const { startedAt, endedAt } = request;
      const matches = lines.filter(line => {
        if (!line.toLowerCase().includes(id)) return false;
        const stamp = line.match(/^([A-Z][a-z]{2}\s+\d{1,2}) (\d{2}:\d{2}:\d{2})\b/);
        if (!stamp) return false;
        return [startedAt.getFullYear(), endedAt.getFullYear()].some(year => {
          const time = Date.parse(`${stamp[1]} ${year} ${stamp[2]}`);
          return time >= Math.floor(startedAt.getTime() / 1000) * 1000 && time <= endedAt.getTime();
        });
      });
      return { source: 'CoreSimulator', stdout: matches.join('\n').slice(-outputLimit) };
    } finally {
      await file.close();
    }
  } catch (error) {
    return { source: 'CoreSimulator', error: error instanceof Error ? error.message : String(error) };
  }
}

async function readAppLog(request: IosSimulatorLogRequest, appProcess: string): Promise<IosSimulatorLog> {
  const source = `Simulator App (${appProcess})`;
  const timestamp = (date: Date) => `@${Math.floor(date.getTime() / 1000)}`;
  try {
    const { stdout, stderr } = await exec('xcrun', ['simctl', 'spawn', request.deviceId, 'log', 'show',
      '--timezone', 'UTC', '--start', timestamp(request.startedAt), '--end', timestamp(request.endedAt),
      '--style', 'compact', '--color', 'none', '--info', '--predicate', `process == ${JSON.stringify(appProcess)}`],
    { env: { ...process.env, SIMCTL_CHILD_TZ: 'UTC' }, timeout: appLogTimeoutMs, maxBuffer: outputLimit, killSignal: 'SIGKILL' });
    return { source, stdout, stderr };
  } catch (error) {
    const failure = error as Error & { stdout?: string; stderr?: string; code?: number | string; killed?: boolean };
    const errorMessage = failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'App log output exceeded the capture limit.'
      : failure.killed ? `App log query exceeded ${appLogTimeoutMs / 1000} seconds.` : `App log query failed (${failure.code ?? failure.name}).`;
    return { source, stdout: failure.stdout, stderr: failure.stderr, error: errorMessage };
  }
}
