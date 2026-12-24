import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { editorTestLaunch, launchCommand, listConfigurations } from '../src/launch-configurations.js';

let root: string;
const input = { projectHandle: 'project', operationId: 'operation', deviceId: 'emulator-5554', configuration: 'Dev' };
const dev = { name: 'Dev', type: 'dart', request: 'launch' };
const write = (...configurations: object[]) => writeFile(join(root, '.vscode/launch.json'), JSON.stringify({ configurations }));
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'fw-config-')));
  await mkdir(join(root, '.vscode'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('only infers a unique Fliwright debug launch when the workspace has no default entry', async () => {
  const config = { ...dev, cwd: 'apps/client', program: 'lib/main_fliwright.dart', toolArgs: ['--flavor', 'dev'] };
  await mkdir(join(root, config.cwd), { recursive: true });
  await write(dev, { ...config, flutterMode: 'release' });
  expect(await editorTestLaunch(root, input.deviceId)).toBeUndefined();
  await write(dev, config, { ...config, deviceId: 'other' });
  expect(await editorTestLaunch(root, input.deviceId)).toMatchObject({ directory: join(root, config.cwd),
    target: config.program, flutterArgs: ['--flavor', 'dev'] });
  await write(config, { ...config, name: 'Second' });
  await expect(editorTestLaunch(root, input.deviceId)).rejects.toMatchObject({ code: 'AMBIGUOUS_CONFIGURATION' });
  await mkdir(join(root, 'lib'));
  await writeFile(join(root, 'lib/main.dart'), 'void main() {}');
  expect(await editorTestLaunch(root, input.deviceId)).toBeUndefined();
});

it('selects duplicate launch names by revision and revalidates before building', async () => {
  expect(await listConfigurations(root)).toEqual({ hasLaunchFile: false, items: [] });
  await mkdir(join(root, 'apps/client'), { recursive: true });
  const config = { ...dev, cwd: '${workspaceFolder}/apps/client', deviceId: 'avd:Pixel', program: 'lib/dev.dart',
    flutterMode: 'release', env: { APP_ROOT: '${workspaceFolder}' }, args: ['hello world'] };
  await write(dev, config);
  await expect(launchCommand(root, input)).rejects.toMatchObject({ code: 'AMBIGUOUS_CONFIGURATION' });
  const { items } = await listConfigurations(root);
  const selected = { ...input, configuration: items[1].revision };
  await expect(launchCommand(root, selected)).rejects.toMatchObject({ code: 'DEVICE_MISMATCH' });
  expect(await launchCommand(root, { ...selected, destinationKey: 'avd:Pixel' })).toMatchObject({
    directory: join(root, 'apps/client'), target: 'lib/dev.dart', env: { APP_ROOT: root },
    flutterArgs: ['--release', '--dart-entrypoint-args=hello world'],
  });
  await write(dev, { ...config, args: ['different'] });
  await expect(launchCommand(root, selected)).rejects.toMatchObject({ code: 'CONFIGURATION_CHANGED' });
});

it('rejects invalid launch fields and external targets', async () => {
  for (const extra of [{ toolArgs: ['--no-machine'] }, { toolArgs: ['-dother'] }, { toolArgs: ['--target=lib/other.dart'] },
    { program: '../other.dart' }, { cwd: '..' }, { envFile: 'debug.env' }, { program: '${unknown}/test.dart' }]) {
    await write({ ...dev, ...extra });
    await expect(launchCommand(root, input)).rejects.toThrow();
  }
  await symlink(tmpdir(), join(root, 'outside'), 'junction');
  await write({ ...dev, program: 'outside/missing.dart' });
  await expect(launchCommand(root, input)).rejects.toMatchObject({ code: 'INVALID_LAUNCH_DIRECTORY' });
});

it('reports the Flutter flavor without exposing other launch arguments', async () => {
  await write(
    { ...dev, toolArgs: ['--flavor', 'dev', '--dart-define=PRIVATE=value'] },
    { ...dev, name: 'UAT', toolArgs: ['--flavor=uat'] },
    { ...dev, name: 'Prod', toolArgs: ['--flavor', 'dev', '--flavor=prod'] },
    { ...dev, name: 'Workspace', toolArgs: ['--flavor=${workspaceFolderBasename}'] },
    { ...dev, name: 'Entrypoint args', args: ['--flavor', 'ignored'] },
    { ...dev, name: 'Missing value', toolArgs: ['--flavor', '--dart-define=PRIVATE=value'] },
    { ...dev, name: 'Unknown variable', toolArgs: ['--flavor=${unknown}'] },
  );
  const { items } = await listConfigurations(root);
  expect(items.map(item => item.flavor)).toEqual(['dev', 'uat', 'prod', basename(root), undefined, undefined, undefined]);
  expect(JSON.stringify(items)).not.toContain('PRIVATE');
  expect(await launchCommand(root, input)).toMatchObject({
    summary: { flavor: 'dev' },
    flutterArgs: ['--debug', '--flavor', 'dev', '--dart-define=PRIVATE=value'],
  });
});
