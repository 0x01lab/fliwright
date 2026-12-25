import { expect, it, vi } from 'vitest';
import { cp, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { connectServer, openProject } from '@fliwright/client';

// Exercise the actual CLI layout. Give each failure case private copies of the
// parser and notebooks so it cannot remove anything from the user's install.
async function runtimeFixture(root: string) {
  const local = join(root, 'FliwrightServer');
  const cli = resolve('../fliwright-cli');
  const core = resolve('../fliwright-core');
  await cp(join(cli, 'dist'), join(local, 'dist'), { recursive: true });
  await cp(join(cli, 'package.json'), join(local, 'package.json'));
  const scope = join(local, 'node_modules/@fliwright');
  await mkdir(scope, { recursive: true });
  await symlink(join(cli, 'node_modules'), join(root, 'node_modules'), 'dir');
  for (const asset of ['dist', 'package.json', 'tool', 'pubspec.yaml', 'pubspec.lock']) {
    await cp(join(core, asset), join(scope, 'core', asset), { recursive: true });
  }
  // Error classification relies on the server and CLI sharing one Core module.
  for (const asset of ['dist', 'package.json']) {
    await cp(join(cli, 'node_modules/@fliwright/server', asset), join(scope, 'server', asset), { recursive: true });
  }
  await symlink(join(core, 'node_modules'), join(scope, 'core/node_modules'), 'dir');
  for (const file of ['tool/source_index.dart', 'tool/source_routes.dart', 'pubspec.yaml', 'pubspec.lock']) {
    expect(await readFile(join(scope, 'core', file))).toEqual(await readFile(join(core, file)));
  }
  return { session: join(local, 'dist/session'), parser: join(scope, 'core/tool/source_index.dart') };
}

it.each([false, true])('serves Studio map and notebook requests from an external Server (missing assets: %s)', async missing => {
  const root = await mkdtemp(join(tmpdir(), 'fw-notebook-'));
  vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', join(root, 'runtime'));
  try {
    const { session, parser } = await runtimeFixture(root);
    if (missing) {
      await rm(join(session, 'shared/notebook/capture.mjs'));
      await rm(parser);
    }
    const { client, hello } = (await connectServer(join(session, 'shared/server.js'), join(root, 'server')))!;
    try {
      const projectHandle = await openProject(client, root, 'blackbox', ['execute'], 'Read test notebooks');
      const list = client.call('explore.notebook.list', { projectHandle, input: {} });
      if (missing) {
        await expect(list).rejects.toMatchObject({ code: 'REQUEST_FAILED', details: {
          method: 'explore.notebook.list', cause: 'ERR_MODULE_NOT_FOUND',
        } });
        await writeFile(join(root, 'pubspec.yaml'), 'name: sample');
        const whitebox = await openProject(client, root, 'whitebox', ['execute', 'whitebox'], 'Read test sources');
        await expect(client.call('map.live', { projectHandle: whitebox })).rejects.toMatchObject({
          code: 'REQUEST_FAILED', details: { method: 'map.live', cause: 'SourceAnalysisError' },
        });
      } else {
        await expect(list).resolves.toMatchObject({ items: [] });
        await expect(import(pathToFileURL(join(session, 'shared/notebook/map.mjs')).href)).resolves.toHaveProperty('notebook');
      }
    } finally {
      try { await client.call('server.stop', { instanceId: hello.instanceId, operationId: randomUUID() }); }
      finally { client.close(); }
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);

it('collects through the portable extension bundle and a separate development server', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fliwright-bundled-test-tree-'));
  try {
    const { bundleExtension } = await import(pathToFileURL(resolve('scripts/bundle-extension.mjs')).href);
    const bundle = join(root, 'extension.mjs');
    await bundleExtension({ entryPoints: ['src/testing/TestCatalogCollector.ts'], outfile: bundle, sourcemap: false });
    await symlink(resolve('../../node_modules'), join(root, 'node_modules'), 'dir');
    await writeFile(join(root, 'portable.test.ts'), `import { test } from 'vitest'; test.for(['首页', 'assets'])('refresh %s', () => {});`);
    const source = `import { TestCatalogCollector } from ${JSON.stringify(pathToFileURL(bundle).href)};
      console.log(JSON.stringify(await new TestCatalogCollector().collect(${JSON.stringify(root)}, 'portable.test.ts')));`;
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', source], {
      env: { ...process.env, FLIWRIGHT_SERVER_DIR: join(root, 'runtime') }, timeout: 25000,
    });
    expect(JSON.parse(stdout)).toEqual({ nodes: [
      { kind: 'test', title: 'refresh 首页' }, { kind: 'test', title: 'refresh assets' },
    ] });
  } finally { await rm(root, { recursive: true, force: true }); }
}, 40_000);
