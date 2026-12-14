import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:net';
import { reply } from './protocol.js';

const maxLineBytes = 1024 * 1024;

export function createHost(): Server {
  const instanceId = randomUUID();
  return createServer(socket => {
    let pending = Buffer.alloc(0);
    socket.on('error', () => socket.destroy());
    socket.on('data', chunk => {
      pending = Buffer.concat([pending, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
      let end: number;
      while ((end = pending.indexOf(10)) !== -1) {
        if (end > maxLineBytes) return socket.destroy();
        const response = reply(pending.toString('utf8', 0, end), instanceId);
        pending = pending.subarray(end + 1);
        if (response) socket.write(`${JSON.stringify(response)}\n`);
      }
      if (pending.length > maxLineBytes) socket.destroy();
    });
  });
}
