import { createConnection, type Socket } from 'node:net';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { capabilities, hello, FrameDecoder, maxFrameBytes, maxPending, maxQueuedBytes, protocolVersion, RpcError, type Hello, type Params } from '@fliwright/protocol';

export class LocalClient extends EventEmitter {
  private pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private negotiated = new Set<string>();
  private constructor(private readonly socket: Socket) {
    super();
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      for (const request of this.pending.values()) request.reject(new RpcError('SERVER_DISCONNECTED'));
      this.pending.clear();
      this.emit('disconnect');
    });
    const decoder = new FrameDecoder();
    socket.on('data', (chunk: Buffer) => {
      try {
        decoder.push(chunk, line => {
          const { id, result, error, jsonrpc, method, params } = JSON.parse(line);
          if (jsonrpc !== '2.0') throw new Error();
          if (id === undefined && ['server.draining', 'task.event', 'app.event', 'project.event'].includes(method)) {
            this.emit(method, params);
            return;
          }
          const request = this.pending.get(id);
          if (!request || (error === undefined) === (result === undefined)) throw new Error();
          this.pending.delete(id);
          if (error) request.reject(new RpcError(error.data?.reason ?? 'RPC_ERROR', error.data?.exitCode, error.data?.details));
          else request.resolve(result);
        });
      } catch { socket.destroy(); }
    });
  }

  static async connect(path: string, version = protocolVersion, requested = capabilities, name = 'fliwright') {
    const socket = createConnection(path);
    try {
      socket.setTimeout(3000, () => socket.destroy(new RpcError('SERVER_TIMEOUT')));
      await once(socket, 'connect');
      const client = new LocalClient(socket);
      const response = await client.call<Hello>('server.hello', { client: name, clientVersion: '0.1.1', protocolVersions: [version], capabilities: requested }, 3000);
      const result = hello.safeParse(response);
      if (!result.success || result.data.protocolVersion !== version) throw new RpcError('PROTOCOL_MISMATCH');
      client.negotiated = new Set(requested.filter(method => result.data.capabilities.includes(method)));
      socket.setTimeout(0);
      return { client, hello: result.data };
    } catch (error) { socket.destroy(); throw error; }
  }

  call<T>(method: string, params: Params = {}, timeoutMs = 30000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.socket.destroyed) throw new RpcError('SERVER_DISCONNECTED');
      if (method !== 'server.hello' && !this.negotiated.has(method)) throw new RpcError('CAPABILITY_UNAVAILABLE');
      if (this.pending.size >= maxPending) throw new RpcError('TOO_MANY_REQUESTS');
      const id = randomUUID();
      const frame = JSON.stringify({ jsonrpc: '2.0', id, method, params });
      const bytes = Buffer.byteLength(frame);
      if (bytes > maxFrameBytes) throw new RpcError('FRAME_TOO_LARGE');
      if (this.socket.writableLength + bytes + 1 > maxQueuedBytes) throw new RpcError('QUEUE_FULL');
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RpcError('SERVER_TIMEOUT'));
        this.socket.destroy();
      }, timeoutMs);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value as T); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      this.socket.write(frame + '\n');
    });
  }
  close() { this.socket.destroy(); }
}
