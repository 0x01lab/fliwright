import { execFile } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { RpcError } from '@fliwright/protocol';

export interface Simulator {
  id: string;
  name: string;
  platform: string;
  kind: string;
  state: string;
  osVersion?: string;
  avdName?: string;
}

const exec = promisify(execFile);
const secret = randomBytes(32);
export type RunTool = (command: string, args: string[]) => Promise<void | { stdout: string; stderr: string }>;
export const runTool: RunTool = async (command, args) => {
  return exec(command, args, { timeout: 30000, maxBuffer: 1024 * 1024 });
};

async function stat(path: string) {
  return lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
}

// A server-issued token binds review to the exact instance, including an AVD's registration.
// Paths and executable arguments always come from the host, never from RPC parameters.
function action(device: Simulator, kind: 'delete' | 'unregister', identity: unknown, execute: (run: RunTool) => Promise<void>) {
  const token = createHmac('sha256', secret).update(JSON.stringify([
    device.platform, device.id, device.name, device.state, device.osVersion, identity,
  ])).digest('hex');
  return { removal: { kind, token }, execute };
}

async function checkLocks(directory: string) {
  const locks = (await readdir(directory)).filter(file => file.endsWith('.lock'));
  if (!locks.length) return;
  // Android leaves lock files behind after shutdown. Check for open files before deleting.
  if (process.platform === 'darwin') {
    try { await exec('/usr/sbin/lsof', ['-t', '+d', directory], { timeout: 5000 }); }
    catch (error) {
      const result = error as {code?: number; stdout?: string; stderr?: string};
      if (result.code === 1 && !result.stdout && !result.stderr) return;
    }
  }
  throw new RpcError('SIMULATOR_IN_USE');
}

export async function removalAction(device: Simulator) {
  if (device.kind !== 'simulator') return;
  if (device.platform === 'ios' && device.state === 'shutdown' &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(device.id)) {
    return action(device, 'delete', null, async run => { await run('xcrun', ['simctl', 'delete', device.id]); });
  }
  const name = device.avdName;
  if (device.platform !== 'android' || !name || device.id !== 'avd:' + name || device.name !== name ||
      !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name) || !['shutdown', 'unavailable'].includes(device.state)) return;
  const env = process.env;
  const home = env.ANDROID_EMULATOR_HOME || env.ANDROID_USER_HOME || join(homedir(), '.android');
  const root = env.ANDROID_AVD_HOME || join(home, 'avd');
  if (!isAbsolute(root)) return;
  const ini = join(root, name + '.ini');
  const file = await stat(ini);
  if (!file?.isFile() || file.size > 65536) return;
  const config = await readFile(ini, 'utf8');
  const paths = [...config.matchAll(/^path\s*=\s*(.+)$/gm)].map(match => match[1].trim());
  const relative = [...config.matchAll(/^path\.rel\s*=\s*(.+)$/gm)].map(match => join(root, '..', match[1].trim()));
  if (paths.length !== 1 || !isAbsolute(paths[0])) return;
  const identity = [file.dev, file.ino, file.ctimeMs, config];
  const directory = join(root, name + '.avd');
  if (device.state === 'unavailable') {
    for (const path of [...paths, ...relative, directory]) if (await stat(path)) return;
    // Preserve the registration as a backup. Never follow a missing external data path.
    return action(device, 'unregister', identity, () => rename(ini, ini + '.removed-' + randomUUID()));
  }
  const data = await stat(directory);
  if (!data?.isDirectory() || [...paths, ...relative].some(path => path !== directory) ||
      !(await stat(join(directory, 'config.ini')))?.isFile()) return;
  return action(device, 'delete', [...identity, data.dev, data.ino], async run => {
    await checkLocks(directory);
    const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || join(homedir(), 'Library', 'Android', 'sdk');
    const manager = join(sdk, 'cmdline-tools', 'latest', 'bin', 'avdmanager');
    await run(await stat(manager) ? manager : 'avdmanager', ['delete', 'avd', '-n', name]);
    if (await stat(ini) || await stat(directory)) throw new RpcError('SIMULATOR_DELETE_INCOMPLETE');
  });
}
