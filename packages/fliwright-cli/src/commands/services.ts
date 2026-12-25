import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { installRuntime, type ServiceRole } from './service-runtime.js';

interface Settings { port?: number; gitlab?: string; server?: string; }
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const launch = (...args: string[]) => spawnSync('/bin/launchctl', args, { encoding: 'utf8' });
const domain = `gui/${process.getuid?.()}`;

function toolPath() {
  // Do not persist npm's temporary PATH entries or project-local node_modules.
  const paths = [dirname(process.execPath)];
  for (const tool of ['flutter','dart','pod','pnpm','adb','emulator','git']) {
    const result = spawnSync('/usr/bin/which', [tool], { encoding: 'utf8' });
    const path = result.stdout?.trim() ?? '';
    if (result.status === 0 && path.startsWith('/') && !path.includes('/node_modules/')) paths.push(dirname(path));
  }
  return [...new Set([...paths, '/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin','/usr/sbin','/sbin'])].join(':');
}

function bootstrap(label: string, plist: string, root: string, args: string[]) {
  mkdirSync(dirname(plist), { recursive: true });
  const data = {
    Label: label, ProgramArguments: [process.execPath, ...args], WorkingDirectory: root,
    EnvironmentVariables: { PATH: toolPath() }, RunAtLoad: true, KeepAlive: { SuccessfulExit: false },
    ThrottleInterval: 30, ExitTimeOut: 60, Umask: 63,
    StandardOutPath: join(root, 'service.log'), StandardErrorPath: join(root, 'error.log'),
  };
  const xml = execFileSync('/usr/bin/plutil', ['-convert','xml1','-o','-','--','-'], { input: JSON.stringify(data) });
  const temp = `${plist}.${process.pid}`;
  writeFileSync(temp, xml, { mode: 0o600, flag: 'wx' });
  renameSync(temp, plist);
  const result = launch('bootstrap', domain, plist);
  if (result.status !== 0) {
    renameSync(plist, join(root, 'stopped.plist'));
    throw new Error(`无法加载 ${label}。${result.stderr.trim()}`);
  }
}

async function checkPort(port: number) {
  await new Promise<void>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', (error: NodeJS.ErrnoException) => reject(error.code === 'EADDRINUSE' ? new Error(`端口已被占用 ${port}，请检查正在运行的服务。`) : error));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve()));
  });
}

function initializeCloud(bin: string, config: string, values: Settings) {
  execFileSync(process.execPath, [bin, 'init', dirname(config)]);
  const data = json(config);
  if (values.port) {
    data.port = values.port;
    data.publicUrl = `http://127.0.0.1:${data.port}`;
  }
  if (values.gitlab) data.repositoryHosts = [values.gitlab.toLowerCase()];
  writeFileSync(config, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
}

function pairWorker(bin: string, config: string, server: string) {
  const host = dirname(config);
  if (existsSync(host)) throw new Error(`已有 Worker 目录，请检查 ${host}。配对码尚未使用。`);
  const paired = spawnSync(process.execPath, [bin, 'pair', server, host], { stdio: ['inherit', 'ignore', 'inherit'], timeout: 30000 });
  if (paired.status !== 0 || !existsSync(config)) {
    try { rmdirSync(host); } catch { /* Never delete saved credentials or nonempty directories. */ }
    throw new Error('配对失败，请在 Cloud 检查配对状态。');
  }
}

async function ready(role: ServiceRole, config: string, pid: number) {
  try {
    const data = json(config);
    if (role === 'cloud') {
      const response = await fetch(`http://127.0.0.1:${data.port}/healthz`, { redirect: 'error', signal: AbortSignal.timeout(1000) });
      if (response.ok && (await response.json() as { status: string }).status === 'ok') return { role, pid, status: 'healthy', url: data.publicUrl };
    } else {
      const state = json(join(data.root ?? join(dirname(config), 'runtime'), 'logs', 'service.json'));
      if (state.pid === pid && state.components.control === 'running' && state.state === 'healthy') return { role, pid, status: 'connected', url: data.serverUrl };
    }
  } catch { /* Service may still be writing its status or binding its socket. */ }
}

export async function manageService(role: ServiceRole, action: 'start' | 'status' | 'stop', values: Settings, signal: AbortSignal) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || parseInt(process.versions.node) < 26 || !process.getuid?.())
    throw new Error('请使用 Apple Silicon Mac 的普通用户和原生 Node.js 26+。');
  const home = homedir();
  const root = join(home, '.fliwright', 'services', role);
  const cloud = role === 'cloud';
  const config = cloud ? join(root, 'server.json') : join(root, 'host', 'worker.json');
  const label = `com.fliwright.${role}.${createHash('sha256').update(home).digest('hex').slice(0, 12)}`;
  const service = `${domain}/${label}`;
  const plist = join(home, 'Library', 'LaunchAgents', `${label}.plist`);
  if (launch('print', domain).status !== 0) throw new Error('请先登录 Mac 桌面。');
  const loaded = launch('print', service).status === 0;
  if (action === 'stop') {
    if (loaded && launch('bootout', service).status !== 0) throw new Error(`无法停止 ${role}`);
    if (existsSync(plist)) renameSync(plist, join(root, 'stopped.plist'));
    return { role, status: 'stopped' };
  }
  if (action === 'status' && !loaded) return { role, status: 'stopped' };
  const existing = existsSync(config) ? json(config) : undefined;
  if (existing && ((values.port && existing.port !== values.port) || (values.gitlab && !existing.repositoryHosts?.includes(values.gitlab.toLowerCase()))))
    throw new Error(`启动参数与已有配置不一致，请检查 ${config}。原配置已保留。`);
  if (values.server && (loaded || existing)) throw new Error('本机已有 Worker，请用 fliwright worker start 恢复。配对码尚未使用。');
  if (!loaded) {
    if (cloud) await checkPort(existing?.port ?? values.port ?? 4780);
    else if (!existing && !values.server) throw new Error('请先在 Cloud 添加 Worker 主机。');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const bin = await installRuntime(role, root, signal);
    signal.throwIfAborted();
    if (cloud && !existing) initializeCloud(bin, config, values);
    if (values.server) pairWorker(bin, config, values.server);
    bootstrap(label, plist, root, [bin, cloud ? 'server' : 'run', config]);
  }
  const until = Date.now() + 90000;
  do {
    signal.throwIfAborted();
    const job = launch('print', service).stdout;
    const pid = Number(job?.match(/^\s*pid = (\d+)/m)?.[1]);
    if (pid && job.includes('state = running')) {
      const result = await ready(role, config, pid);
      if (result) return result;
    }
    if (action === 'status') break;
    await delay(250, undefined, { signal });
  } while (Date.now() < until);
  throw new Error(`${role} 尚未就绪，请检查 ${join(root, 'error.log')}`);
}
