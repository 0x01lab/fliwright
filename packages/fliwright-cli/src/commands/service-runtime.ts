import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cliVersion } from '../version.js';

export type ServiceRole = 'cloud' | 'worker';

const runtimeNames = { cloud: '@fliwright/cloud', worker: '@fliwright/cloud-worker' };

// Keep the service alive after npm clears its npx cache. Only commit a complete,
// version-matched installation, isolated from the caller's project and .npmrc.
export async function installRuntime(role: ServiceRole, root: string, signal: AbortSignal) {
  const name = runtimeNames[role];
  const bin = `fliwright-${role}`;
  const release = join(root, cliVersion);
  function executable(prefix: string) {
    const dir = join(prefix, 'node_modules', name);
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (manifest.name !== name || manifest.version !== cliVersion || manifest.bin?.[bin] !== bin || !existsSync(join(dir, bin))) {
      throw new Error(`Invalid ${name}@${cliVersion} installation in ${prefix}`);
    }
    return join(dir, bin);
  }
  if (existsSync(release)) return executable(release);
  const temp = mkdtempSync(join(root, '.install-'));
  try {
    writeFileSync(join(temp, 'package.json'), JSON.stringify({ private: true }));
    const bundled = join(dirname(process.execPath), 'npm');
    await new Promise<void>((resolve, reject) => {
      const child = spawn(existsSync(bundled) ? bundled : 'npm', ['install', '--prefix', temp, '--no-global', '--ignore-scripts',
        '--no-audit', '--no-fund', '--no-package-lock', '--save-exact', `${name}@${cliVersion}`], {
        cwd: temp, signal, stdio: ['ignore', 'ignore', 'inherit'],
      });
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error(`npm 安装 ${name}@${cliVersion} 失败，请检查 registry 和版本。`)));
    });
    signal.throwIfAborted();
    executable(temp);
    renameSync(temp, release);
  } finally { rmSync(temp, { recursive: true, force: true }); }
  return executable(release);
}
