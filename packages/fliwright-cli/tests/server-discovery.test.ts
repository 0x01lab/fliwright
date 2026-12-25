import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capabilities, FrameDecoder, maxFrameBytes, protocolVersion } from '@fliwright/protocol';
import { LocalClient, connectServer, openProject, restartServer, serverDirectory } from '@fliwright/client';
import { expect, it, vi } from 'vitest';
import { connectSharedServer, manageServer } from '../dist/session/shared/client.js';
import { sharedOperation } from '../dist/session/shared/operations.js';
import { SESSION_PACKAGE_VERSION, SESSION_VERSION } from '../dist/session/client.js';

const entry = fileURLToPath(new URL('../dist/session/shared/server.js', import.meta.url));
const unixTest = it.skipIf(process.platform === 'win32');

unixTest('Studio and CLI reuse a busy legacy instance without launching a second server', async () => {
  const home = await realpath(await mkdtemp('/tmp/fw-studio-'));
  const root = join(home, '.fliwright', 'server', 'default');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const endpoint = join(root, 'rpc.sock');
  const instanceId = 'legacy';
  const old = createServer(socket => {
    const decoder = new FrameDecoder();
    socket.on('data', chunk => decoder.push(chunk, line => {
      const { id, method } = JSON.parse(line);
      const result = method === 'server.hello'
        ? { instanceId, serverVersion: '0.1.1', workerVersion: '1', protocolVersion, maxFrameBytes, capabilities }
        : { instanceId, serverVersion: '0.1.1', state: 'ready', activeCount: 1, retainedCount: 1 };
      socket.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
    }));
  });
  await writeFile(join(root, 'instance.json'), JSON.stringify({ instanceId, endpoint, pid: process.pid }));
  old.listen(endpoint);
  await once(old, 'listening');
  vi.stubEnv('HOME', home);
  vi.stubEnv('FLIWRIGHT_SERVER_DIR', undefined);
  try {
    const result = await manageServer('start') as { instanceId: string; endpoint: string };
    expect(result.instanceId).toBe(instanceId);
    const studio = await LocalClient.connect(result.endpoint, protocolVersion, ['map.snapshot'], 'studio');
    try {
      expect(studio.hello.instanceId).toBe(result.instanceId);
      expect(await manageServer('status')).toMatchObject({ instanceId: result.instanceId });
      expect(await manageServer('start')).toMatchObject({ instanceId: result.instanceId });
      expect(old.listening).toBe(true);
    } finally { studio.client.close(); }
  } finally {
    vi.unstubAllEnvs();
    old.close();
    await rm(home, { recursive: true, force: true });
  }
}, 15000);

unixTest('all historical sockets and concurrent clients share one owner across restarts', async () => {
  const home = await realpath(await mkdtemp('/tmp/fw-global-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('FLIWRIGHT_SERVER_DIR', undefined);
  try {
    const base = join(home, '.fliwright', 'server');
    expect(serverDirectory()).toBe(join(base, 'default'));
    expect(await manageServer('status')).toEqual({ state: 'stopped' });
    await expect(readdir(base)).rejects.toMatchObject({ code: 'ENOENT' });
    const [cli, editor, studio] = await Promise.all([connectSharedServer(), connectServer(entry), manageServer('start')]);
    const id = cli!.hello.instanceId;
    cli!.client.close(); editor!.client.close();
    expect(studio).toMatchObject({ instanceId: id, serverRevision: expect.any(Number) });
    expect(editor!.hello.instanceId).toBe(id);
    const check = async (expected: string) => {
      for (const name of ['default', 'default-v2', 'default-v3', 'default-v4']) {
        const directory = join(base, name);
        const endpoint = join(directory, 'rpc.sock');
        const owner = JSON.parse(await readFile(join(directory, 'instance.json'), 'utf8'));
        const { client, hello } = await LocalClient.connect(endpoint);
        try {
          expect(hello.instanceId).toBe(expected);
          expect(owner).toMatchObject({ instanceId: expected, pid: hello.pid, endpoint });
        } finally { client.close(); }
      }
    };
    await check(id);
    const legacy = await LocalClient.connect(join(base, 'default-v4', 'rpc.sock'));
    try {
      await expect(legacy.client.call('server.restart', { instanceId: id, operationId: 'old-client' }))
        .rejects.toMatchObject({ code: 'SERVER_DOWNGRADE' });
    } finally { legacy.client.close(); }
    vi.stubEnv('FLIWRIGHT_SERVER_DIR', join(home, 'isolated'));
    try {
      expect(await manageServer('status')).toEqual({ state: 'stopped' });
      expect(await manageServer('start')).toMatchObject({ instanceId: expect.not.stringMatching(id) });
    } finally {
      await manageServer('stop');
      vi.stubEnv('FLIWRIGHT_SERVER_DIR', undefined);
    }
    await check(id);
    const replacement = await restartServer(entry);
    expect(replacement).not.toBe(id);
    await check(replacement);
  } finally {
    try { await manageServer('stop'); } finally { vi.unstubAllEnvs(); await rm(home, { recursive: true, force: true }); }
  }
}, 20000);

unixTest('serves only simulators to Studio before a project is open', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-sim-'));
  const tools = join(root, 'tools');
  await mkdir(tools);
  const tool = async (name: string, text: string) => writeFile(join(tools, name), `#!/bin/sh\n${text}\n`, { mode: 0o700 });
  await tool('xcrun', `echo '{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-26-5":[{"udid":"ios-id","name":"QA","state":"Booted"}]}}'`);
  await tool('adb', `printf 'List of devices attached\\nphone device\\n'`);
  const scans = join(root, 'scans');
  await tool('emulator', `echo scan >> "${scans}"; echo Studio_AVD`);
  vi.stubEnv('HOME', root);
  vi.stubEnv('PATH', tools);
  try {
    const { client, hello } = (await connectSharedServer(root))!;
    try {
      const studio = await LocalClient.connect(join(root, 'rpc.sock'), protocolVersion, ['simulators.list'], 'studio');
      try {
        await vi.waitFor(async () => expect(await readFile(scans, 'utf8')).toBe('scan\n'), { timeout: 5000 });
        await Promise.all([studio.client.call('simulators.list'), client.call('simulators.list')]);
        expect(await readFile(scans, 'utf8')).toBe('scan\n');
      } finally { studio.client.close(); }
      const result = await client.call<{ devices: { id: string }[] }>('simulators.list', { refresh: true });
      expect(await readFile(scans, 'utf8')).toBe('scan\nscan\n');
      expect(result.devices.map(item => item.id)).toEqual(process.platform === 'darwin' ? ['avd:Studio_AVD', 'ios-id'] : ['avd:Studio_AVD']);
      await expect(client.call('devices.list', { input: {} })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      await expect(client.call('simulators.list', { input: {} })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    } finally {
      await client.call('server.stop', { instanceId: hello.instanceId, operationId: 'cleanup' });
      client.close();
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

unixTest('shares device occupancy across clients and clears it when the worker releases the device', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-devices-'));
  const control = join(root, 'sessions', 'worker');
  const tools = join(root, 'tools');
  const socketPath = join(root, 'worker.sock');
  let automationDeviceIds = ['emulator-5554'];
  let generation = 'current';
  let connected = false;
  const worker = createServer(socket => {
    socket.on('data', () => socket.end(JSON.stringify({ data: {
      generation, automationDeviceIds, connected, deviceId: 'emulator-5554', pid: process.pid,
      leaseScope: connected ? 'endpoint' : 'none',
    } }) + '\n'));
  });
  try {
    await Promise.all([mkdir(control, { recursive: true }), mkdir(tools), mkdir(join(root, 'tasks'))]);
    await Promise.all([
      writeFile(join(control, 'control.json'), JSON.stringify({ cwd: root, generation, version: SESSION_VERSION,
        packageVersion: SESSION_PACKAGE_VERSION, socket: socketPath, pid: process.pid })),
      writeFile(join(root, 'tasks', 'run.json'), JSON.stringify({ sessionId: 'worker', generation, cwd: root, runtimeRoot: root, pid: process.pid })),
      writeFile(join(tools, 'xcrun'), '#!/bin/sh\necho \'{"devices":{}}\'\n', { mode: 0o700 }),
      writeFile(join(tools, 'emulator'), '#!/bin/sh\nprintf "Pixel\nTablet\n"\n', { mode: 0o700 }),
      writeFile(join(tools, 'adb'), '#!/bin/sh\ncase "$1 $2 $3" in\n  "devices -l ") printf "List of devices attached\nemulator-5554 device\nemulator-5556 device\n" ;;\n  "-s emulator-5554 emu") echo Pixel ;;\n  "-s emulator-5556 emu") echo Tablet ;;\n  *) echo 16 ;;\nesac\n', { mode: 0o700 }),
    ]);
    worker.listen(socketPath);
    await once(worker, 'listening');
    vi.stubEnv('HOME', root);
    vi.stubEnv('PATH', tools);
    vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', root);
    const { client, hello } = (await connectSharedServer(root))!;
    const studio = await LocalClient.connect(join(root, 'rpc.sock'), protocolVersion, ['simulators.list'], 'studio');
    const list = async (reader: LocalClient) => (await reader.call<{ devices: { id: string; activity: string; destinationKey: string }[] }>('simulators.list')).devices;
    try {
      const [first, second] = await Promise.all([list(client), list(studio.client)]);
      expect(first).toEqual(second);
      expect(first).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'emulator-5554', destinationKey: 'avd:Pixel', activity: 'automation' }),
        expect.objectContaining({ id: 'emulator-5556', destinationKey: 'avd:Tablet', activity: 'idle' }),
      ]));
      automationDeviceIds = [];
      expect((await list(studio.client)).every(device => device.activity === 'idle')).toBe(true);
      automationDeviceIds = ['emulator-5554'];
      generation = 'different';
      expect((await list(client)).every(device => device.activity === 'idle')).toBe(true);

      await rm(join(root, 'tasks', 'run.json'));
      generation = 'current';
      automationDeviceIds = [];
      connected = true;
      const projectHandle = await openProject(client, root, 'blackbox', ['observe', 'execute'], 'Observe shared device state');
      await client.call('session.list', { projectHandle });
      expect(await list(studio.client)).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'emulator-5554', activity: 'session' }),
        expect.objectContaining({ id: 'emulator-5556', activity: 'idle' }),
      ]));
      expect(await client.call('devices.list', { projectHandle, input: {} })).toMatchObject({
        devices: expect.arrayContaining([expect.objectContaining({ id: 'emulator-5554', activity: 'session' })]),
      });
    } finally {
      studio.client.close();
      await rm(join(control, 'control.json'));
      await client.call('server.stop', { instanceId: hello.instanceId, operationId: 'cleanup' });
      client.close();
    }
  } finally {
    worker.close();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

unixTest('a historical task whose PID was reused does not keep discovery on an obsolete server', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-stale-'));
  await mkdir(join(root, 'tasks'));
  await writeFile(join(root, 'tasks', 'old.json'), JSON.stringify({
    sessionId: 'old', generation: 'old', pid: process.pid, cwd: join(root, 'removed-project'),
  }));
  const { client, hello } = (await connectSharedServer(root))!;
  try {
    expect(await client.call('server.status')).toMatchObject({ activeCount: 0, retainedCount: 0 });
    await client.call('server.stop', { instanceId: hello.instanceId, operationId: 'stop' });
  } finally {
    client.close();
    if (hello.pid) { try { process.kill(hello.pid); } catch {} }
    await rm(root, { recursive: true, force: true });
  }
});

unixTest.each([[false,false], [true,false], [true,true]])('editor discovery handles an older shared server (retained = %s, config = %s)', async (retained, canReadConfig) => {
  const root = await realpath(await mkdtemp('/tmp/fw-upgrade-'));
  const endpoint = join(root, 'rpc.sock');
  const instanceId = 'older';
  const methods = capabilities.filter(method => !['session.acquire', ...(canReadConfig ? [] : ['project.config', 'devices.discoverVm'])].includes(method));
  const stops: string[] = [];
  const old = createServer(socket => {
    const decoder = new FrameDecoder();
    socket.on('data', chunk => decoder.push(chunk, line => {
      const { id, method, params } = JSON.parse(line);
      const reply = (result: unknown) => socket.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
      if (method === 'server.hello') reply({ instanceId, serverVersion: '0.1.1', workerVersion: '0.1.1', protocolVersion, maxFrameBytes, capabilities: methods });
      else if (method === 'project.config') reply({testDir: 'specs'});
      else if (method === 'server.status') reply({ instanceId, state: 'ready', activeCount: 0, retainedCount: Number(retained) });
      else if (method === 'server.stop') {
        stops.push(params.instanceId);
        reply({ accepted: true });
        old.close();
      } else reply({ projectHandle: 'p', permissions: ['observe', 'execute', 'control'] });
    }));
  });
  await writeFile(join(root, 'instance.json'), JSON.stringify({ instanceId, endpoint, pid: process.pid }));
  old.on('close', () => rm(join(root, 'instance.json'), { force: true }));
  old.listen(endpoint);
  await once(old, 'listening');
  vi.stubEnv('FLIWRIGHT_SERVER_DIR', root);
  try {
    await writeFile(join(root, 'fliwright.config.ts'), `export default { testDir: 'specs' };`);
    const context = { cwd: root, requestId: 'check', signal: AbortSignal.timeout(8000) };
    const config = sharedOperation('project.config', {}, context, entry);
    if (canReadConfig) {
      await expect(config).resolves.toEqual({testDir:'specs'});
      expect(stops).toEqual([]);
    } else if (retained) {
      await expect(config).rejects.toMatchObject({ code: 'SERVER_BUSY' });
      expect(stops).toEqual([]);
    } else {
      const devices = sharedOperation('devices.discoverVm', { ports: [] }, context, entry);
      expect(await Promise.all([config, devices])).toEqual([expect.objectContaining({ testDir: 'specs' }), []]);
      expect(stops).toEqual([instanceId]);
    }
  } finally {
    vi.unstubAllEnvs();
    if (old.listening) old.close();
    else {
      const next = await connectSharedServer(root, false);
      if (next) {
        try { await next.client.call('server.stop', { instanceId: next.hello.instanceId, operationId: 'cleanup' }); }
        finally { next.client.close(); }
      }
    }
    await rm(root, { recursive: true, force: true });
  }
}, 12000);

unixTest('deletes reviewed AVDs on the server, preserves orphan registrations and invalidates cached clients', async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-avd-'));
  const avds = join(root, '.android', 'avd');
  const data = join(avds, 'Test.avd');
  await mkdir(data, { recursive: true });
  await writeFile(join(data, 'config.ini'), 'AvdId=Test');
  await writeFile(join(avds, 'Test.ini'), 'path=' + data + '\npath.rel=avd/Test.avd\n');
  await writeFile(join(avds, 'Orphan.ini'), 'path=' + join(root, 'missing') + '\n');
  const tool = async (name: string, text: string) => writeFile(join(root, name), '#!/bin/sh\n' + text + '\n', { mode: 0o700 });
  await tool('xcrun', 'echo \'{"devices":{}}\'');
  await tool('adb', 'echo "List of devices attached"');
  await tool('emulator', 'for name in Test Orphan; do if [ -f "$HOME/.android/avd/$name.ini" ]; then echo "$name"; fi; done');
  await tool('avdmanager', 'echo "$@" >> "$HOME/calls"; /bin/mv "$HOME/.android/avd/Test.ini" "$HOME/old.ini"; /bin/mv "$HOME/.android/avd/Test.avd" "$HOME/old.avd"');
  vi.stubEnv('HOME', root);
  vi.stubEnv('PATH', root);
  try {
    const { client, hello } = (await connectSharedServer(root))!;
    try {
      const { devices } = await client.call<{devices:{id:string;removal:{kind:string;token:string}}[]}>('simulators.list');
      expect(devices.map(device => device.removal.kind)).toEqual(['unregister', 'delete']);
      const targets = devices.map(({id, removal}) => ({id, token:removal.token}));
      const input = { operationId: 'cleanup-avd', targets, confirmed: true };
      await expect(client.call('simulators.delete', { ...input, confirmed: false })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      const observer = await LocalClient.connect(join(root, 'rpc.sock'), protocolVersion, ['simulators.list'], 'studio');
      try {
        await expect(observer.client.call('simulators.delete', input)).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' });
        expect(await client.call('simulators.delete', input)).toEqual({ results: targets.map(({id}) => ({id, removed:true})) });
        expect(await observer.client.call('simulators.list')).toMatchObject({ devices: [] });
      } finally { observer.client.close(); }
      expect(await readFile(join(root, 'calls'), 'utf8')).toBe('delete avd -n Test\n');
      const backup = (await readdir(avds)).find(name => name.startsWith('Orphan.ini.removed-'));
      expect(await readFile(join(avds, backup!), 'utf8')).toContain(join(root, 'missing'));
    } finally {
      await client.call('server.stop', {instanceId:hello.instanceId, operationId:'stop'});
      client.close();
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(root, {recursive:true, force:true});
  }
});

unixTest('powers an Android AVD on and off via its exact live serial', { timeout: 30000 }, async () => {
  const root = await realpath(await mkdtemp('/tmp/fw-power-'));
  const tool = async (name: string, script: string) => writeFile(join(root, name), '#!/bin/sh\n' + script, { mode: 0o700 });
  await tool('xcrun', 'echo \'{"devices":{}}\'');
  await tool('emulator', [
    'if [ "$1" = "-list-avds" ]; then echo QA; exit 0; fi',
    'echo "$@" >> "$HOME/actions"',
    'echo "Loading QA snapshot"',
    'echo "QA boot diagnostic" >&2',
    'echo online > "$HOME/status"',
  ].join('\n'));
  await tool('adb', [
    'case "$*" in',
    '  "devices -l") echo "List of devices attached"; if [ -s "$HOME/status" ]; then echo "emulator-5554 device"; fi ;;',
    '  "-s emulator-5554 emu avd name") echo QA ;;',
    '  "-s emulator-5554 emu kill") echo "$@" >> "$HOME/actions"; : > "$HOME/status" ;;',
    '  *) echo 16 ;;',
    'esac',
  ].join('\n'));
  vi.stubEnv('HOME', root);
  vi.stubEnv('PATH', root);
  try {
    const { client, hello } = (await connectSharedServer(root))!;
    try {
      expect(await client.call('simulators.boot', { operationId: 'boot', id: 'avd:QA' })).toEqual({ id: 'emulator-5554', state: 'online' });
      expect(await client.call('simulators.list')).toMatchObject({ devices: [{ canBoot: false, canShutdown: true }] });
      expect(await client.call('simulators.shutdown', { operationId: 'stop', id: 'emulator-5554', avdName: 'QA' }))
        .toEqual({ id: 'avd:QA', state: 'shutdown' });
      const flags = process.platform === 'darwin' && process.arch === 'arm64' ? ' -gpu host -grpc-use-token' : '';
      expect(await readFile(join(root, 'actions'), 'utf8')).toBe('-avd QA' + flags + '\n-s emulator-5554 emu kill\n');
      const { client: studio } = await LocalClient.connect(join(root, 'rpc.sock'), protocolVersion, capabilities, 'studio');
      try {
        await studio.call('simulators.boot', { operationId: 'studio-boot', id: 'avd:QA' });
        const args = (await readFile(join(root, 'actions'), 'utf8')).trim().split('\n').at(-1)!.split(' ');
        expect(args).toEqual(expect.arrayContaining(['-avd', 'QA', '-no-window', '-grpc-use-token']));
        await studio.call('simulators.shutdown', { operationId: 'studio-stop', id: 'emulator-5554', avdName: 'QA' });
        await client.call('simulators.boot', { operationId: 'cli-again', id: 'avd:QA' });
        expect((await readFile(join(root, 'actions'), 'utf8')).trim().split('\n').at(-1)).toBe('-avd QA' + flags);
      } finally { studio.close(); }
      const history = await client.call<{items: {text: string}[]}>('simulators.logs', { id: 'avd:QA' });
      expect(history.items.map(line => line.text)).toEqual(expect.arrayContaining([
        'Starting Android emulator', 'Loading QA snapshot', 'QA boot diagnostic', 'Simulator online · emulator-5554',
      ]));
    } finally {
      await client.call('server.stop', { instanceId: hello.instanceId, operationId: 'stop-server' });
      client.close();
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

unixTest.each(['upgrade', 'stale', 'newer', 'release', 'protocol', 'conflict'])('handles a historical v4 owner during %s', async mode => {
  const home = await realpath(await mkdtemp('/tmp/fw-migrate-'));
  const base = join(home, '.fliwright', 'server');
  const stops: string[] = [];
  let retainedCount = 1;
  const serve = async (instanceId: string) => {
    const root = join(base, instanceId);
    await mkdir(root, { recursive: true, mode: 0o700 });
    const endpoint = join(root, 'rpc.sock');
    const old = createServer(socket => {
      const decoder = new FrameDecoder();
      socket.on('data', chunk => decoder.push(chunk, line => {
        const { id, method } = JSON.parse(line);
        const metadata = { instanceId, serverVersion: mode === 'release' ? '0.10.0' : '0.1.1', serverRevision: mode === 'newer' ? 10000 : undefined };
        const result = method === 'server.hello'
          ? { ...metadata, workerVersion: '1', protocolVersion: mode === 'protocol' ? 42 : protocolVersion, maxFrameBytes, capabilities }
          : { ...metadata, state: 'ready', activeCount: 0, retainedCount };
        socket.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
        if (method === 'server.stop' || method === 'server.restart') { stops.push(instanceId); old.close(); }
      }));
    });
    await writeFile(join(root, 'instance.json'), JSON.stringify({ instanceId, endpoint, pid: process.pid }));
    old.on('close', () => rm(join(root, 'instance.json'), { force: true }));
    old.listen(endpoint);
    await once(old, 'listening');
    return old;
  };
  const owners = [await serve('default-v4')];
  if (mode === 'conflict') owners.push(await serve('default'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('FLIWRIGHT_SERVER_DIR', undefined);
  try {
    if (mode === 'protocol' || mode === 'conflict') {
      await expect(manageServer('start')).rejects.toMatchObject({ code: mode === 'protocol' ? 'PROTOCOL_MISMATCH' : 'SERVER_CONFLICT' });
      expect(stops).toEqual([]);
      await expect(readFile(join(base, 'default-v3', 'instance.json'))).rejects.toMatchObject({ code: 'ENOENT' });
      return;
    }
    expect(await manageServer('start')).toMatchObject({ instanceId: 'default-v4', endpoint: join(base, 'default-v4', 'rpc.sock') });
    if (mode === 'upgrade') expect(await manageServer('status')).toMatchObject({ upgradePending: true, protocolVersion });
    retainedCount = 0;
    if (mode === 'stale') {
      // A new editor can still have the same old CLI on disk. Relaunching it cannot upgrade the Server.
      const dist = join(home, 'dist');
      const staleEntry = join(dist, 'session/shared/server.js');
      await mkdir(join(dist, 'session/shared'), { recursive: true });
      await writeFile(staleEntry, '');
      await writeFile(join(home, 'package.json'), JSON.stringify({ version: '0.1.1' }));
      await writeFile(join(dist, 'server-version.json'), JSON.stringify({ version: '0.1.1', revision: 0, protocol: protocolVersion }));
      const connection = await connectServer(staleEntry);
      try {
        expect(connection).toMatchObject({ upgradePending: false, hello: { instanceId: 'default-v4' } });
        expect(stops).toEqual([]);
      } finally { connection?.client.close(); }
      return;
    }
    expect(await manageServer('status')).toMatchObject({ instanceId: 'default-v4' });
    expect(stops).toEqual([]);
    if (mode === 'newer' || mode === 'release') {
      expect(await manageServer('start')).toMatchObject({ instanceId: 'default-v4' });
      await expect(restartServer(entry)).rejects.toMatchObject({ code: 'SERVER_DOWNGRADE' });
      expect(stops).toEqual([]);
    } else {
      const [a, b] = await Promise.all([manageServer('start'), manageServer('start')]);
      expect(a).toMatchObject({ instanceId: b.instanceId, endpoint: join(base, 'default', 'rpc.sock'), serverRevision: expect.any(Number) });
      expect(stops).toEqual(['default-v4']);
    }
  } finally {
    if (stops.length) await manageServer('stop');
    for (const owner of owners) if (owner.listening) owner.close();
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
}, 20000);
