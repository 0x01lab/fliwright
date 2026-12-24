import { spawn } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from '@vscode/test-electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporaryRoot = process.platform === 'darwin' ? '/tmp' : os.tmpdir();
const platform = process.platform === 'darwin' && process.arch === 'arm64' ? 'darwin-arm64' : undefined;
const extensionTestsPath = path.join(root, 'tests', 'integration', 'suite', 'index.cjs');
const launchArgs = [
  '--disable-workspace-trust',
  '--force-disable-user-env',
  '--disable-gpu',
  '--skip-add-to-recently-opened',
];

// Recent macOS VS Code archives ship `Code` while older test-electron releases
// still resolve the launcher as `Electron`. Resolve the downloaded install once
// and pass the actual executable to runTests so the host test remains portable.
const downloadedExecutable = await downloadAndUnzipVSCode({
  version: process.env.FLIWRIGHT_VSCODE_VERSION ?? 'stable',
  platform,
  cachePath: path.join(root, '.vscode-test'),
});
const vscodeExecutablePath = fs.existsSync(downloadedExecutable)
  ? downloadedExecutable
  : downloadedExecutable.endsWith('/Contents/MacOS/Electron')
    ? downloadedExecutable.replace(/\/Electron$/, '/Code')
    : downloadedExecutable;

if (!fs.existsSync(vscodeExecutablePath)) {
  throw new Error(`VS Code executable was not found at ${downloadedExecutable}`);
}

const testEnv = profile => ({
  FLIWRIGHT_SERVER_CLI: path.resolve(root, '../fliwright-cli/dist/index.js'),
  FLIWRIGHT_SERVER_DIR: path.join(profile, 'server'), FLIWRIGHT_RUNTIME_ROOT: path.join(profile, 'runtime'),
});
async function cleanup(profile) {
  if (fs.existsSync(path.join(profile, 'server/instance.json'))) {
    await runCommand(process.execPath, [testEnv(profile).FLIWRIGHT_SERVER_CLI, 'server', 'stop', '--json'],
      { env: { ...process.env, ...testEnv(profile) } });
  }
  await fs.promises.rm(profile, { recursive: true, force: true });
}

if (process.argv.includes('--vsix')) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const vsixPath = path.join(root, `${manifest.name}-${manifest.version}.vsix`);
  if (!fs.existsSync(vsixPath)) throw new Error(`Packaged VSIX not found: ${vsixPath}`);

  const profile = await fs.promises.mkdtemp(path.join(temporaryRoot, 'fw-vsix-'));
  const live = process.env.FLIWRIGHT_RECORDING_FIXTURE_URL;
  const workspace = path.join(profile, 'fixture');
  const extensionsDir = path.join(profile, 'extensions');
  const userDataDir = path.join(profile, 'user-data');
  const testHarnessDir = path.join(profile, 'test-harness');
  try {
    const [cliPath, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath, { platform });
    await runCommand(cliPath, [
      ...cliArgs,
      `--extensions-dir=${extensionsDir}`,
      `--user-data-dir=${userDataDir}`,
      '--install-extension', vsixPath,
    ], { shell: process.platform === 'win32' });

    // VS Code starts extension tests from a development extension. Use a tiny
    // runner so the Fliwright extension itself is loaded from the installed VSIX.
    await fs.promises.mkdir(testHarnessDir);
    await fs.promises.writeFile(path.join(testHarnessDir, 'package.json'), JSON.stringify({
      name: 'fliwright-vsix-test-harness',
      publisher: 'fliwright',
      version: '0.0.0',
      engines: { vscode: manifest.engines.vscode },
      main: './extension.cjs',
      ...(live && { activationEvents: ['onStartupFinished'] }),
    }));
    await fs.promises.writeFile(path.join(testHarnessDir, 'extension.cjs'), 'exports.activate = () => {};\n');
    if (live) {
      await fs.promises.mkdir(workspace);
      await fs.promises.writeFile(path.join(workspace, 'fliwright.config.ts'), 'export default {};');
      await fs.promises.mkdir(path.join(workspace, 'node_modules/@fliwright'), {recursive:true});
      for (const dependency of ['vitest', '@fliwright/core', '@fliwright/vitest']) {
        const modules = dependency === '@fliwright/vitest' ? '../fliwright-tdd/node_modules' : 'node_modules';
        await fs.promises.symlink(path.resolve(root, modules, dependency), path.join(workspace, 'node_modules', dependency), 'dir');
      }
      await fs.promises.mkdir(path.join(userDataDir, 'User'), {recursive:true});
      await fs.promises.writeFile(path.join(userDataDir, 'User/settings.json'), JSON.stringify({
        'fliwright.tddTakeOverEnabled': true, 'fliwright.autoDiscoverVmService': false,
        'window.dialogStyle': 'custom', 'workbench.startupEditor': 'none',
      }));
    }
    const options = {
      vscodeExecutablePath,
      extensionDevelopmentPath: testHarnessDir,
      extensionTestsPath,
      extensionTestsEnv: {
        ...testEnv(profile),
        ...(live && {
          FLIWRIGHT_TEST_PROFILE: profile, FLIWRIGHT_TEST_NODE: process.execPath,
          FLIWRIGHT_VM_URL: live, FLIWRIGHT_SESSION: '',
        }),
        FLIWRIGHT_TEST_VSIX_ROOT: extensionsDir,
        FLIWRIGHT_TEST_VSIX_VERSION: manifest.version,
      },
      launchArgs: [
        `--extensions-dir=${extensionsDir}`,
        `--user-data-dir=${userDataDir}`,
        ...launchArgs,
        ...(live ? [workspace, '--remote-debugging-port=0'] : []),
      ],
    };
    if (live) {
      // Extension test mode suppresses modal dialogs. Run the harness in a normal isolated window.
      const receipt = path.join(profile, 'result.json');
      await fs.promises.writeFile(path.join(testHarnessDir, 'extension.cjs'), `
        exports.activate = () => { setImmediate(async () => {
          let result = {ok:true};
          try { await require(${JSON.stringify(extensionTestsPath)}).run(); }
          catch (error) { result = {ok:false, message:String(error.stack).replace(/(?:https?|wss?):\\S+/g,'[local]')}; }
          require('node:fs').writeFileSync(${JSON.stringify(receipt)},JSON.stringify(result));
          await require('vscode').commands.executeCommand('workbench.action.quit');
        }); };
      `);
      await runCommand(vscodeExecutablePath, [...options.launchArgs, '--new-window', '--skip-welcome', '--skip-release-notes',
        '--extensionDevelopmentPath=' + testHarnessDir], { env: {...process.env, ...options.extensionTestsEnv}, timeout: 120000 });
      const result = JSON.parse(await fs.promises.readFile(receipt, 'utf8'));
      if (!result.ok) throw new Error(result.message);
      console.log('Live VSIX recording, CLI publication and TDD takeover passed');
    } else await runTests(options);
  } finally {
    await cleanup(profile);
  }
} else {
  const profile = await fs.promises.mkdtemp(path.join(temporaryRoot, 'fw-vs-dev-'));
  try {
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: root,
      extensionTestsEnv: { ...testEnv(profile), FLIWRIGHT_SERVER_CLI: '' },
      extensionTestsPath,
      launchArgs: ['--disable-extensions', `--user-data-dir=${profile}`, ...launchArgs],
    });
  } finally {
    await cleanup(profile);
  }
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${signal ?? `code ${code}`}`));
    });
  });
}
