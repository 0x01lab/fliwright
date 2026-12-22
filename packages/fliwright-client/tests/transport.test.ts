import { expect, it } from 'vitest';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { FrameDecoder, maxFrameBytes } from '@fliwright/protocol';
import { LocalClient } from '../src/index.js';

it.skipIf(process.platform === 'win32')('matches out-of-order responses around notifications and rejects unavailable methods locally', async () => {
  const root = await mkdtemp('/tmp/fw-client-');
  const socket = `${root}/test.sock`;
  const server = createServer(connection => {
    const decoder = new FrameDecoder();
    const pending: string[] = [];
    connection.on('data', chunk => decoder.push(chunk, line => {
      const { id, method, params } = JSON.parse(line);
      const response = (result: unknown) => JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n';
      if (method === 'server.hello') connection.write(response({ instanceId: 'test', serverVersion: '1', workerVersion: '1', protocolVersion: 1, maxFrameBytes, capabilities: ['server.status'] }));
      else {
        pending.push(response(params.index));
        if (pending.length === 2) connection.write(pending[1] + '{"jsonrpc":"2.0","method":"server.draining","params":{"reason":"test"}}\n' + pending[0]);
      }
    }));
  });
  server.listen(socket);
  await once(server, 'listening');
  try {
    const { client } = await LocalClient.connect(socket);
    try {
      const event = once(client, 'server.draining');
      await expect(client.call('server.stop')).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' });
      expect(await Promise.all([1, 2].map(index => client.call('server.status', { index })))).toEqual([1, 2]);
      expect(await event).toEqual([{ reason: 'test' }]);
    } finally { client.close(); }
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});
