import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:net';
import { classifyError } from '@fliwright/cli/capabilities/robot';
import { ProjectRuntime, Rejected } from '../projects/runtime.js';
import { ResourceError } from '../projects/resources.js';
import { failure, reply } from './protocol.js';

const maxLineBytes = 1024 * 1024;

export function createHost(): Server {
  const instanceId = randomUUID();
  return createServer({ allowHalfOpen: true }, socket => {
    let ready = false;
    let pending = Buffer.alloc(0);
    let queue = Promise.resolve();
    function send(response: unknown) {
      if (!socket.writable || !response) return;
      const line = JSON.stringify(response);
      if (Buffer.byteLength(line) > maxLineBytes) {
        socket.write(JSON.stringify(failure((response as { id: string }).id, -32002, 'response-too-large')) + '\n');
      } else socket.write(line + '\n');
    }
    const runtime = new ProjectRuntime(params => send({ jsonrpc: '2.0', method: 'task.event', params }));
    async function dispatch(id: string, method: string, params: Record<string, unknown>) {
      if (!ready) return failure(id, -32001, 'handshake-required');
      try {
        return { jsonrpc: '2.0', id, result: await runtime.call(method, params, id) };
      } catch (error) {
        // CLI errors may contain device endpoints, project paths or credentials.
        const reason = error instanceof Rejected || error instanceof ResourceError ? error.message : classifyError(error).code;
        const code = reason === 'method-not-found' ? -32601 : -32003;
        return { jsonrpc: '2.0', id, error: { code, message: reason, data: { reason } } };
      }
    }
    socket.on('error', () => socket.destroy());
    socket.once('close', () => runtime.close());
    socket.once('end', () => { void queue.finally(() => socket.end()); });
    socket.on('data', chunk => {
      pending = Buffer.concat([pending, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
      let end: number;
      while ((end = pending.indexOf(10)) !== -1) {
        if (end > maxLineBytes) return socket.destroy();
        const line = pending.toString('utf8', 0, end);
        pending = pending.subarray(end + 1);
        queue = queue.then(async () => {
          if (socket.destroyed) return;
          const response = reply(line, instanceId, dispatch);
          if (response && !(response instanceof Promise) && 'result' in response) ready = true;
          send(await response);
        }).catch(() => { socket.destroy(); });
      }
      if (pending.length > maxLineBytes) socket.destroy();
    });
  });
}
