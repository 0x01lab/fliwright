import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHost, protocolVersion, type TaskEvent } from '../src/index.js';
import { reply } from '../src/ipc/protocol.js';
import { ProjectRuntime } from '../src/projects/runtime.js';

function fixture(name: string): string {
  return readFileSync(new URL(`../../../studio/contracts/${name}`, import.meta.url), 'utf8');
}

const [hello, welcome, event] = readFileSync(new URL('./fixtures/host-ipc-v1.jsonl', import.meta.url), 'utf8').trimEnd().split('\n');

describe('Studio IPC v1', () => {
  it('replays the Studio host handshake and project-scoped task notification', () => {
    expect(reply(hello, 'host-01')).toEqual(JSON.parse(welcome));
    const expected: TaskEvent = {
      projectId: 'demo', taskId: 'explore-01', runId: 'run-01', seq: 7,
      state: 'running', kind: 'observation', artifactRef: 'obs-07',
    };
    expect(JSON.parse(event)).toEqual({ jsonrpc: '2.0', method: 'task.event', params: expected });
    expect(reply(event, 'host-01')).toBeUndefined();
  });

  it('keeps offline selection and graph references consistent', () => {
    const { formatVersion, snapshot, selection, properties, viewport } = JSON.parse(fixture('offline-map.json'));
    expect(formatVersion).toBe(1);
    expect(viewport).toEqual({ center: [0, 0], zoom: 1 });
    expect(snapshot.projectId).toBe(JSON.parse(event).params.projectId);
    expect(selection).toEqual({ projectId: snapshot.projectId, revision: snapshot.revision, kind: 'surface', ids: ['product'] });
    expect(properties.product).toEqual({ route: '/product/:id', state: 'In stock', scenario: 'Returning user' });
    const nodes = new Set(snapshot.surfaces.map(({ id }: { id: string }) => id));
    expect(nodes.size).toBe(8);
    expect(snapshot.transitions).toHaveLength(8);
    const incoming = [];
    const outgoing = [];
    for (const edge of snapshot.transitions) {
      expect(nodes.has(edge.fromId) && nodes.has(edge.toId)).toBe(true);
      if (edge.toId === 'product') incoming.push(edge.fromId);
      if (edge.fromId === 'product') outgoing.push(edge.toId);
    }
    expect(incoming).toEqual(['search', 'saved']);
    expect(outgoing).toEqual(['cart']);
  });

  it('rejects incompatible versions, malformed params and unknown calls', () => {
    const request = JSON.parse(hello);
    request.params.protocolVersion = protocolVersion + 1;
    expect(reply(JSON.stringify(request), 'host')).toMatchObject({
      id: request.id, error: { code: -32001, data: { protocolVersion, recoverable: false } },
    });
    request.params.capabilities = [1];
    expect(reply(JSON.stringify(request), 'host')).toMatchObject({ error: { code: -32602 } });
    request.method = 'task.start';
    expect(reply(JSON.stringify(request), 'host')).toMatchObject({ error: { code: -32601 } });
    expect(reply('{', 'host')).toMatchObject({ error: { code: -32700 } });
  });

  it('accepts split UTF-8 and consecutive frames over a real Unix socket', async () => {
    const directory = mkdtempSync('/tmp/studio-test-');
    const path = join(directory, 'host.sock');
    const host = createHost();
    try {
      host.listen(path);
      await once(host, 'listening');
      const socket = connect(path);
      const first = Buffer.from(hello.replace('hello-1', '测试'));
      const split = first.indexOf('测') + 1;
      socket.write(first.subarray(0, split));
      await once(socket, 'connect');
      socket.write(first.subarray(split));
      socket.end(`\n${hello}\n`);
      let output = '';
      for await (const chunk of socket.setEncoding('utf8')) output += chunk;
      const responses = output.trimEnd().split('\n').map(line => JSON.parse(line));
      expect(responses.map(response => response.id)).toEqual(['测试', 'hello-1']);
      expect(responses[0].result).toEqual(responses[1].result);
      expect(responses[0].result.instanceId).toBeTruthy();
    } finally {
      host.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

it('returns platform metadata for a trusted project without executing its tests', async () => {
  const root = mkdtempSync('/tmp/studio-catalog-');
  const runtime = new ProjectRuntime(() => {});
  try {
    symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'dir');
    writeFileSync(join(root, 'phone.test.ts'), `
      import { test } from 'vitest';
      test('phone', { meta: { fliwrightPlatform: 'android' } }, () => { throw new Error('ran body'); });
    `);
    const project = await runtime.call('project.open', { path: root, trusted: true }, 'open') as { projectId: string };
    const result = await runtime.call('tests.catalog', { projectId: project.projectId, pattern: 'phone.test.ts' }, 'list');
    expect(result).toMatchObject({ files: [{ errors: [], cases: [{ titlePath: ['phone'], platform: 'android' }] }] });
  } finally {
    runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

it('requires a handshake, scopes the project, and gates device and map mutations without leaking endpoints', async () => {
  const root = mkdtempSync('/tmp/studio-untrusted-');
  const path = join(root, 'host.sock');
  const host = createHost();
  try {
    host.listen(path);
    await once(host, 'listening');
    const socket = connect(path);
    const calls = [
      ['project.open', { path: root }],
      ['host.hello', { protocolVersion, capabilities: ['robot', 'map.review', 'future'] }],
      ['project.open', { path: root, trusted: false }],
      ['task.start', { projectId: 'other' }],
    ];
    const frames = calls.map(([method, params], i) => JSON.stringify({ jsonrpc: '2.0', id: String(i), method, params }));
    socket.end(frames.join('\n') + '\n');
    let body = '';
    for await (const chunk of socket.setEncoding('utf8')) body += chunk;
    const [before, hello, project, mismatch] = body.trim().split('\n').map(line => JSON.parse(line));
    expect(before.error.message).toBe('handshake-required');
    expect(hello.result.capabilities).toEqual(['robot', 'map.review']);
    expect(project.result.trusted).toBe(false);
    expect(mismatch.error.message).toBe('project-mismatch');
    const { projectId } = project.result;
    const client = connect(path);
    const secret = 'ws://127.0.0.1:1/private';
    const whitebox = ['map.coverage', 'map.evidence', 'map.snapshot', 'task.snapshot'];
    const methods = ['tests.catalog', 'task.start', 'task.replay', 'task.pause', 'map.apply', 'map.discard', 'map.refresh', ...whitebox];
    const restricted = methods.map(method => JSON.stringify({ jsonrpc: '2.0', id: method, method,
      params: { projectId, vmUrl: secret, ...(whitebox.includes(method) && { mode: 'whitebox', trustProject: true }) } }));
    client.end([...frames.slice(1, 3), ...restricted].join('\n') + '\n');
    let output = '';
    for await (const chunk of client.setEncoding('utf8')) output += chunk;
    expect(output).not.toContain(secret);
    expect(output.trim().split('\n').slice(2).map(line => JSON.parse(line).error.data.reason))
      .toEqual(methods.map(() => 'trust-required'));
  } finally {
    host.close();
    rmSync(root, { recursive: true, force: true });
  }
});
