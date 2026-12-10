import { WebSocketServer, WebSocket } from 'ws';
import type { Server, IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { CloudError, workerControlRequestSchema, workerSlotRecoveryResultSchema, type ExecutionSlot, type WorkerControlMessage, type WorkerSlotRecovery } from '@fliwright/cloud-protocol';
import type { CloudStore } from './CloudStore.js';
import type { SlotRecoveryStatus } from './catalog-scan-status.js';

const recoveryTimeoutMs = 6 * 60_000;

/** Only authenticated Workers may upgrade. HTTP uploads remain a separate data plane. */
export function attachWorkerControl(server: Server, options: {
  store: CloudStore;
  authenticate(request: IncomingMessage): string;
  handle(request: IncomingMessage, operation: string, body: unknown): unknown;
}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 + 65536, perMessageDeflate: false });
  type Peer = { workerId: string; alive: boolean; catalogScanner: boolean; slotRecovery?: boolean; slot?: { id: string; deviceId: string } };
  type Recovery = { command: WorkerSlotRecovery; socket: WebSocket; generation: number; expiresAt: number; delivered: boolean; status: SlotRecoveryStatus };
  type FailureReason = Extract<SlotRecoveryStatus, { state: 'failed' }>['reason'];
  const peers = new Map<WebSocket, Peer>();
  const recoveries = new Map<string, Recovery>();
  const failRecovery = (recovery: Recovery, reason: FailureReason) => {
    recovery.status = { id: recovery.command.id, slotId: recovery.command.slotId, state: 'failed', reason };
  };
  const currentRecovery = (workerId: string) => {
    const recovery = recoveries.get(workerId);
    if (recovery?.status.state === 'running' && recovery.expiresAt <= options.store.now())
      failRecovery(recovery, 'timed_out');
    return recovery;
  };
  const recoverySockets = (workerId: string) => [...peers].filter(([socket, peer]) =>
    peer.workerId === workerId && peer.slotRecovery && socket.readyState === WebSocket.OPEN);
  const send = (socket: WebSocket, message: WorkerControlMessage) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 8 * 1024 * 1024) { socket.terminate(); return; }
    socket.send(JSON.stringify(message));
  };
  const upgrade = (request: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    if (request.url !== '/api/worker/connect') { socket.destroy(); return; }
    let workerId: string;
    try { workerId = options.authenticate(request); }
    catch {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, ws => {
      const peer: Peer = { workerId, alive: true, catalogScanner: false };
      peers.set(ws, peer);
      ws.on('error', () => {});
      ws.on('close', () => {
        peers.delete(ws);
        const recovery = currentRecovery(workerId);
        if (recovery?.socket === ws && recovery.status.state === 'running') failRecovery(recovery, 'worker_disconnected');
      });
      ws.on('pong', () => {
        peer.alive = true;
        options.store.db.prepare('UPDATE workers SET seen_at=? WHERE id=?').run(options.store.now(), workerId);
        if (peer.slot) options.store.db.prepare('UPDATE slots SET runtime_seen_at=? WHERE worker_id=? AND id=? AND runtime_device_id=?')
          .run(options.store.now(), workerId, peer.slot.id, peer.slot.deviceId);
      });
      ws.on('message', (bytes, binary) => {
        let id: string | undefined;
        try {
          if (binary) { ws.close(1003, 'JSON required'); return; }
          const message = workerControlRequestSchema.parse(JSON.parse(bytes.toString()));
          id = message.id;
          if (message.operation === '/api/worker/recovery/result') {
            options.authenticate(request);
            const result = workerSlotRecoveryResultSchema.parse(message.body);
            const recovery = currentRecovery(workerId);
            if (recovery?.socket !== ws || recovery.status.state !== 'running' || !recovery.delivered || recovery.command.id !== result.id)
              throw new CloudError(409, 'Slot recovery request is no longer active');
            if (result.success) {
              try {
                options.store.recoverSlot(workerId, recovery.command.slotId, 'Worker confirmed local process cleanup and device reset', {
                  generation: recovery.generation, deviceId: recovery.command.deviceId,
                });
                recovery.status = { id: result.id, slotId: recovery.command.slotId, state: 'succeeded' };
              } catch (error) {
                failRecovery(recovery, 'slot_changed');
                throw error;
              }
            } else failRecovery(recovery, 'local_recovery_failed');
            send(ws, { type: 'response', id, status: 200, body: { accepted: true } });
            return;
          }
          let body = options.handle(request, message.operation, message.body);
          if (message.operation === '/api/worker/assignments') {
            const input = message.body as { supportsSlotRecovery?: boolean } | null;
            peer.slotRecovery = input?.supportsSlotRecovery === true;
            const recovery = currentRecovery(workerId);
            if (peer.slotRecovery && recovery?.socket === ws && recovery.status.state === 'running' && !recovery.delivered) {
              recovery.delivered = true;
              body = { ...(body as ReturnType<CloudStore['workerAssignments']>), recovery: recovery.command };
            }
          }
          if (message.operation === '/api/worker/scans/claim') peer.catalogScanner = true;
          if (message.operation === '/api/worker/claim') {
            const input = message.body as { slotId: string; deviceId: string };
            peer.slot = { id: input.slotId, deviceId: input.deviceId };
          }
          send(ws, { type: 'response', id, status: 200, body });
        } catch (error) {
          if (!id) { ws.close(1008, 'Invalid control request'); return; }
          const status = error instanceof CloudError ? error.statusCode : error instanceof ZodError ? 400 : 500;
          // Rejection details come from deployment-owned messages and schema paths; never from repository output.
          const detail = error instanceof CloudError ? error.message
            : error instanceof ZodError ? error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; ')
              : undefined;
          send(ws, { type: 'response', id, status, body: { error: 'Worker control operation rejected', ...(detail ? { detail: detail.slice(0, 4000) } : {}) } });
        }
      });
      send(ws, { type: 'wake' });
    });
  };
  server.on('upgrade', upgrade);
  const unsubscribe = options.store.onControlChange((requestId, kind) => {
    for (const [socket, peer] of peers) {
      if (kind === 'worker-credential-revoked' && requestId === peer.workerId) { socket.terminate(); continue; }
      if (kind === 'device-inventory' && requestId !== peer.workerId) continue;
      if (kind === 'catalog-scan-updated' && requestId) {
        const scan = options.store.db.prepare('SELECT status,data FROM catalog_scans WHERE scan_id=?').get(requestId);
        if (scan?.status === 'cancelled' && JSON.parse(String(scan.data)).workerId === peer.workerId)
          send(socket, { type: 'scan-cancel', scanId: requestId });
      }
      if (kind === 'cancelled-requested' && requestId) {
        const request = options.store.getRequest(requestId);
        const latest = options.store.attempts(requestId).at(-1);
        if (request.state === 'cancel_requested' && latest?.workerId === peer.workerId)
          send(socket, { type: 'cancel', requestId });
      }
      send(socket, { type: 'wake' });
    }
  });
  const timer = setInterval(() => {
    for (const [socket, peer] of peers) {
      if (!peer.alive) { socket.terminate(); continue; }
      peer.alive = false;
      socket.ping();
    }
  }, 10000);
  timer.unref();
  return {
    slotRecoveryInProgress(workerId: string, slotId: string) {
      const recovery = currentRecovery(workerId);
      return recovery?.command.slotId === slotId && recovery.status.state === 'running';
    },
    requestSlotRecovery(workerId: string, slotId: string, generation: number, actor: string): SlotRecoveryStatus {
      options.store.expireLeases();
      const slot = options.store.slot(workerId, slotId)!;
      if (slot.state !== 'quarantined' || slot.generation !== generation)
        throw new CloudError(409, '槽位状态已变化，请刷新后重试');
      const previous = currentRecovery(workerId);
      if (previous?.status.state === 'running') {
        if (previous.command.slotId === slotId && previous.generation === generation) return previous.status;
        throw new CloudError(409, '此 Worker 正在恢复另一个槽位');
      }
      const [host, duplicate] = recoverySockets(workerId);
      if (!host || duplicate) throw new CloudError(409, '需要一个在线且支持网页恢复的 Worker 实例');
      const device = options.store.listDevices().find(item => item.workerId === workerId &&
        item.settings.managed && item.settings.slotId === slotId && item.nativeId === slot.deviceId);
      if (!device) throw new CloudError(409, '槽位没有匹配的纳管设备');
      const id = randomUUID();
      const command = { id, workerId, slotId, deviceId: slot.deviceId, platform: device.observation.platform, kind: device.observation.kind };
      const status: SlotRecoveryStatus = { id, slotId, state: 'running' };
      options.store.event(null, 'slot-recovery-requested', { workerId, slotId, generation, recoveryId: id, actor });
      recoveries.set(workerId, { command, generation, status, socket: host[0], expiresAt: options.store.now() + recoveryTimeoutMs, delivered: false });
      send(host[0], { type: 'wake' });
      return status;
    },
    slotRecoveryStatus(workerId: string, slots: ExecutionSlot[]) {
      const recovery = currentRecovery(workerId);
      const generation = recovery && recovery.generation + (recovery.status.state === 'succeeded' ? 1 : 0);
      const visible = recovery && slots.some(slot => slot.id === recovery.command.slotId && slot.generation === generation);
      return {
        slotRecoveryConnected: recoverySockets(workerId).length === 1,
        slotRecoveries: visible ? { [recovery.command.slotId]: recovery.status } : undefined,
      };
    },
    connectedCatalogWorkers() {
      const workerIds = new Set<string>();
      for (const [socket, peer] of peers)
        if (socket.readyState === WebSocket.OPEN && peer.catalogScanner) workerIds.add(peer.workerId);
      return workerIds;
    },
    close() {
      unsubscribe();
      clearInterval(timer);
      server.removeListener('upgrade', upgrade);
      for (const socket of peers.keys()) socket.terminate();
      wss.close();
    },
  };
}

export type WorkerControlChannel = ReturnType<typeof attachWorkerControl>;
