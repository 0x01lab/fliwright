// Also shipped as a standalone ES module for the native Studio installer.
// Keep this file independent of the Server and third-party packages.
import { execFile } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, rename, rm, symlink, realpath } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const serverPackage = '@fliwright/cli';

// Only the extension development host opts in. Do not mutate its shared process environment.
let developmentCLI: string | undefined;
export function configureDevelopmentCLI(cli: string | undefined) {
  developmentCLI = cli;
}

export function developmentDirectory(home = homedir()) {
  return join(home, '.fliwright/server/development');
}

export function isDevelopmentServer() {
  return Boolean(developmentCLI || process.env.FLIWRIGHT_SERVER_CLI);
}

export function serverEntry(env: NodeJS.ProcessEnv = process.env, home = homedir()) {
  const cli = env.FLIWRIGHT_SERVER_CLI || developmentCLI;
  if (cli && !isAbsolute(cli)) throw new Error('FLIWRIGHT_SERVER_CLI must be an absolute path.');
  const server = 'session/shared/server.js';
  if (cli) return join(dirname(cli), server);
  const managed = join(home, '.fliwright/runtime/current/dist', server);
  if (existsSync(managed) && existsSync(join(dirname(managed), '../worker.js')) &&
      existsSync(join(dirname(managed), '../../index.js'))) return managed;
  const bins = [...(env.PATH ?? '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.local/bin')];
  for (const bin of bins) {
    if (!isAbsolute(bin) || bin.includes('/node_modules/')) continue;
    let executable: string;
    try { executable = realpathSync(join(bin, 'fliwright')); } catch { continue; }
    if (!executable.endsWith('/lib/node_modules/@fliwright/cli/dist/index.js')) continue;
    const dist = dirname(executable);
    if (existsSync(join(dist, server)) && existsSync(join(dist, 'session/worker.js'))) return join(dist, server);
  }
  return managed;
}

export interface ServerBuild { version: string; revision: number; protocol: number }

export function formatBuild(build: ServerBuild) {
  return build.version + ' r' + build.revision;
}

/** Compare stable releases first, then the build revision within each release. */
export function compareBuilds(a: ServerBuild, b: ServerBuild) {
  const parts = (build: ServerBuild) => {
    if (!/^\d+\.\d+\.\d+$/.test(build.version)) throw new Error('Unknown Server version ' + build.version);
    const values = [...build.version.split('.').map(Number), build.revision];
    if (!values.every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('Invalid Server build');
    return values;
  };
  const left = parts(a), right = parts(b);
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

export async function installedBuild(entry: string): Promise<ServerBuild | undefined> {
  const dist = dirname(dirname(dirname(entry)));
  try {
    const build: ServerBuild = JSON.parse(await readFile(join(dist, 'server-version.json'), 'utf8'));
    if (!Number.isSafeInteger(build.protocol) || build.protocol < 1) throw new Error('Invalid Server protocol');
    compareBuilds(build, build);
    return build;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Only user-initiated release checks contact the configured registry. */
export async function latestServerVersion() {
  const { stdout } = await promisify(execFile)('npm', ['view', serverPackage + '@latest', 'version', '--json', '--fetch-retries=0'],
    { cwd: homedir(), timeout: 6000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  const version: unknown = JSON.parse(stdout);
  if (typeof version !== 'string' || !/^[0-9]+[.][0-9]+[.][0-9]+$/.test(version) || !version.split('.').map(Number).every(Number.isSafeInteger)) {
    throw new Error('Invalid npm release version.');
  }
  return version;
}

/** Publish a tested copy atomically. Existing processes keep their version directory. */
export async function installServer(source: string | undefined, home = homedir(), required?: ServerBuild) {
  const root = join(home, '.fliwright/runtime');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(root, 'install-'));
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', FLIWRIGHT_SERVER_DIR: join(staging, 'probe') };
  const run = promisify(execFile);
  try {
    const runtime = join(staging, 'server');
    if (source) {
      const from = await realpath(source);
      if (staging.startsWith(from + '/') || from === '/') throw new Error('Select the FliwrightServer folder.');
      for (const file of ['package.json', 'dist/index.js', 'dist/session/worker.js', 'dist/session/shared/server.js']) {
        await access(join(from, file));
      }
      await cp(from, runtime, { recursive: true, verbatimSymlinks: true });
    } else {
      await run('npm', ['install', '--prefix', staging, '--ignore-scripts', '--no-audit', '--no-fund', '--no-save',
        serverPackage + '@>=' + (required?.version ?? '0.1.2')], { cwd: staging, env, timeout: 120000 });
      await symlink(join(staging, 'node_modules', serverPackage), runtime);
    }
    const manifest = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8'));
    if (manifest.name !== serverPackage) throw new Error('Select a Fliwright Server distribution.');
    await access(join(runtime, 'dist/session/shared/server.js'));
    await access(join(runtime, 'dist/session/worker.js'));
    const candidate = await installedBuild(join(runtime, 'dist/session/shared/server.js'));
    if (required && !candidate) throw new Error('Choose a versioned FliwrightServer folder for ' + formatBuild(required) + ' or later.');
    if (candidate && candidate.version !== manifest.version) throw new Error('Server package version mismatch.');
    if (candidate && required) {
      if (candidate.protocol !== required.protocol) throw new Error('Incompatible Server protocol. Update both clients and Server.');
      if (compareBuilds(candidate, required) < 0) throw new Error('Server ' + formatBuild(candidate) + ' is too old. Choose ' + formatBuild(required) + ' or later.');
    }
    const { stdout } = await run(process.execPath, [join(runtime, 'dist/index.js'), 'server', 'status', '--json'],
      { cwd: staging, env, timeout: 15000 });
    const status = JSON.parse(stdout);
    if (!status.ok || status.data?.state !== 'stopped') throw new Error('Server installation check failed.');
    const previous = await installedBuild(serverEntry({}, home));
    if (previous && (!candidate || compareBuilds(candidate, previous) < 0)) {
      throw new Error('Cannot downgrade installed Server ' + formatBuild(previous) + '.');
    }
    const link = join(staging, 'current');
    await symlink(runtime, link);
    await rename(link, join(root, 'current'));
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}
