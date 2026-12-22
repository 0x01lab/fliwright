import WebSocket from 'ws';
import { Protocol } from './Protocol.js';
import type { VMServiceEvent, ProtocolMessage } from './types.js';

type EventCallback = (event: VMServiceEvent) => void;
const viewportCaptureTimeoutMs = 15_000;

/** Global debug logger — set by the host application (e.g. VS Code extension). */
let _debugLog: ((message: string) => void) | undefined;

export function setConnectorDebugLog(fn: ((message: string) => void) | undefined): void {
  _debugLog = fn;
}

export interface MockWebSocket {
  on(event: string, fn: (...args: any[]) => void): void;
  send(data: string): void;
  close(): void;
  terminate?(): void;
}

export class VMServiceConnector {
  private protocol: Protocol;
  private ws: WebSocket | MockWebSocket | null = null;
  private pendingRequests = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private eventListeners: EventCallback[] = [];
  private diagnosticEvents: VMServiceEvent[] = [];
  private diagnosticLimit = 100;
  private mainIsolateId: string | null = null;
  private vmOperatingSystem?: string;

  get connected(): boolean { return this.ws !== null; }

  /** OS reported by getVM during isolate discovery for this connection. */
  get operatingSystem(): string | undefined {
    return this.mainIsolateId ? this.vmOperatingSystem : undefined;
  }

  constructor(protocol?: Protocol) {
    this.protocol = protocol ?? new Protocol();
  }

  async connect(url: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      if (this.ws) {
        this.rejectAllPending(new Error('VM Service connection replaced'));
        this.ws.close();
      }
      this.mainIsolateId = null;
      const socket = new WebSocket(url);
      this.ws = socket;
      socket.on('open', () => resolve());
      socket.on('error', (err: Error) => reject(err));
      socket.on('message', (data: any) => this.handleMessage(data.toString()));
      socket.on('close', () => this.handleSocketClose(socket));
    });
    await this.listenToStreams(['Isolate']);
  }

  async sendRequest(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const resolvedParams = method.startsWith('ext.')
      ? { ...(params ?? {}), isolateId: await this.getMainIsolateId() }
      : params;
    return this.sendProtocolRequest(method, resolvedParams);
  }

  /** Returns the VM's successful reload report, or throws if the VM rejects the reload. */
  async reloadSources(): Promise<unknown> {
    const result = await this.sendProtocolRequest('reloadSources', {
      isolateId: await this.getMainIsolateId(),
    });
    if (typeof result !== 'object' || result === null || !('type' in result) || result.type !== 'ReloadReport'
      || !('success' in result) || typeof result.success !== 'boolean') {
      throw new Error('Dart VM Service did not confirm hot reload with a ReloadReport.');
    }
    if (!result.success) {
      const notices: unknown[] = 'notices' in result && Array.isArray(result.notices) ? result.notices : [];
      const messages = notices.flatMap(notice =>
        typeof notice === 'object' && notice !== null && 'message' in notice && typeof notice.message === 'string'
          ? [notice.message]
          : [],
      );
      throw new Error(messages.length ? `Dart VM rejected hot reload. ${messages.join(' ')}` : 'Dart VM rejected hot reload.');
    }
    return result;
  }

  async listenToStreams(streamIds: string[]): Promise<void> {
    for (const streamId of streamIds) {
      try {
        await this.sendProtocolRequest('streamListen', { streamId });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/already/i.test(message)) throw error;
      }
    }
  }

  getDiagnostics(options: { limit?: number; kinds?: string[]; streams?: string[] } = {}): VMServiceEvent[] {
    const limit = options.limit ?? this.diagnosticLimit;
    const kinds = options.kinds == null ? null : new Set(options.kinds);
    const streams = options.streams == null ? null : new Set(options.streams);
    return this.diagnosticEvents
      .filter((event) => kinds == null || kinds.has(event.kind))
      .filter((event) => streams == null || (event.streamId != null && streams.has(event.streamId)))
      .slice(-limit);
  }

  clearDiagnostics(): void {
    this.diagnosticEvents.length = 0;
  }

  private sendProtocolRequest(method: string, params?: Record<string, unknown>): Promise<unknown> {
    if (!this.ws) throw new Error('Not connected. Call connect() first.');
    const msg = this.protocol.createRequest(method, params);
    const response = new Promise<unknown>((resolve, reject) => { this.pendingRequests.set(msg.id, { resolve, reject }); });
    this.ws.send(JSON.stringify(msg));
    if (typeof params?.isolateId === 'string' &&
        ['ext.fliwright.resetRouteStack', 'ext.fliwright.settle', 'ext.fliwright.handshake'].includes(method)) {
      return response.finally(this.watchDebuggerPause(msg.id, params.isolateId));
    }
    if (method !== 'ext.fliwright.screenshot' || params?.fullPage === 'true') return response;

    // The raster thread can stall while the VM is still responsive. Expire this
    // read before the session owner has to abort the entire driver.
    const settle = params?.waitForAnimations === 'true' ? Number(params.settleTimeout ?? 500) : 0;
    const timeout = viewportCaptureTimeoutMs + (Number.isFinite(settle) && settle > 0 ? settle : 0);
    const timer = setTimeout(() => {
      const pending = this.pendingRequests.get(msg.id);
      this.pendingRequests.delete(msg.id);
      pending?.reject(new DOMException('Flutter did not return a screenshot frame in time.', 'TimeoutError'));
    }, timeout);
    return response.finally(() => clearTimeout(timer));
  }

  // VM queries still work while the debugger has suspended the Dart code
  // serving extension RPCs. Keep the socket open and never resume or replay.
  private watchDebuggerPause(requestId: string, isolateId: string): () => void {
    let probeId: string | undefined;
    const timer = setInterval(() => {
      if (probeId || !this.ws || !this.pendingRequests.has(requestId)) return;
      const probe = this.protocol.createRequest('getIsolate', { isolateId });
      probeId = probe.id;
      this.pendingRequests.set(probe.id, {
        resolve: value => {
          probeId = undefined;
          const kind = (value as { pauseEvent?: { kind?: string } } | null)?.pauseEvent?.kind;
          if (!kind?.startsWith('Pause')) return;
          const request = this.pendingRequests.get(requestId);
          this.pendingRequests.delete(requestId);
          const error = new Error(`Dart debugger paused (${kind}). Continue in the debugger before retrying.`);
          error.name = 'DebuggerPausedError';
          request?.reject(error);
        },
        reject: () => clearInterval(timer),
      });
      try { this.ws.send(JSON.stringify(probe)); }
      catch { this.pendingRequests.delete(probe.id); clearInterval(timer); }
    }, 1000);
    timer.unref();
    return () => {
      clearInterval(timer);
      if (probeId) this.pendingRequests.delete(probeId);
    };
  }

  private async getMainIsolateId(): Promise<string> {
    if (this.mainIsolateId) return this.mainIsolateId;

    const vm = await this.sendProtocolRequest('getVM') as {
      operatingSystem?: string;
      isolates?: Array<{ id?: string; isSystemIsolate?: boolean }>;
    };
    const isolate = (vm.isolates ?? []).find((entry) => entry.id && !entry.isSystemIsolate)
      ?? (vm.isolates ?? []).find((entry) => entry.id);
    if (!isolate?.id) {
      throw new Error('No runnable Dart isolate found in VM Service response.');
    }
    this.vmOperatingSystem = vm.operatingSystem?.toLowerCase();
    this.mainIsolateId = isolate.id;
    return this.mainIsolateId;
  }

  onEvent(callback: EventCallback): () => void {
    this.eventListeners.push(callback);
    return () => {
      const idx = this.eventListeners.indexOf(callback);
      if (idx >= 0) this.eventListeners.splice(idx, 1);
    };
  }

  disconnect(options: { force?: boolean } = {}): void {
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      this.mainIsolateId = null;
      this.rejectAllPending(new Error('VM Service disconnected'));
      if (options.force && socket.terminate) socket.terminate();
      else socket.close();
    } else {
      this.rejectAllPending(new Error('VM Service disconnected'));
    }
    this.eventListeners.length = 0;
    this.clearDiagnostics();
  }

  attachMock(mockWS: MockWebSocket): void {
    if (this.ws && this.ws !== mockWS) {
      this.rejectAllPending(new Error('VM Service connection replaced'));
      this.ws.close();
    }
    this.ws = mockWS;
    this.mainIsolateId = null;
    mockWS.on('message', (data: string) => this.handleMessage(data));
    mockWS.on('close', () => this.handleSocketClose(mockWS));
  }

  private handleMessage(raw: string): void {
    let msg: ProtocolMessage;
    try {
      msg = JSON.parse(raw) as ProtocolMessage;
    } catch {
      console.error('[fliwright] Failed to parse message:', raw);
      return;
    }
    if (msg.id && this.pendingRequests.has(msg.id)) {
      const { resolve, reject } = this.pendingRequests.get(msg.id)!;
      this.pendingRequests.delete(msg.id);
      try { resolve(this.protocol.parseResponse(msg)); } catch (err) { reject(err instanceof Error ? err : new Error(String(err))); }
      return;
    }
    if (msg.method === 'streamNotify' && msg.params) {
      const params = msg.params as any;
      this.handleIsolateLifecycleEvent(params.streamId, params.event);
      // Dart VM Service Extension events use extensionKind / extensionData
      // (not kind / data).  Fall back to kind / data for backward-compat and
      // test mocks that use the simpler format.
      const event: VMServiceEvent = {
        kind: params.event?.extensionKind ?? params.event?.kind ?? 'unknown',
        timestamp: Date.now(),
        data: params.event?.extensionData ?? params.event?.data ?? params.event ?? {},
        streamId: params.streamId,
      };
      // Android's VM adds routing metadata to extensionData. It belongs to the
      // stream transport, outside the extension's strictly validated payload.
      if (params.event?.extensionData && Object.hasOwn(event.data, '__destinationStream')) {
        const data = { ...event.data };
        delete data.__destinationStream;
        event.data = data;
      }
      this.recordDiagnostic(event);
      const rawKind = params.event?.kind;
      const rawExtKind = params.event?.extensionKind;
      _debugLog?.(`[VM] streamNotify: event.kind=${rawKind} event.extensionKind=${rawExtKind} → resolved=${event.kind} dataKeys=${Object.keys(event.data).join(',')}`);
      this.eventListeners.forEach((cb) => cb(event));
    } else if (msg.method) {
      _debugLog?.(`[VM] received: method=${msg.method}`);
    }
  }

  private rejectAllPending(error: Error): void {
    for (const { reject } of this.pendingRequests.values()) { reject(error); }
    this.pendingRequests.clear();
  }

  private handleSocketClose(socket: WebSocket | MockWebSocket): void {
    // A stale socket must not tear down requests belonging to a newer attach.
    if (this.ws !== socket) return;
    this.ws = null;
    this.mainIsolateId = null;
    this.rejectAllPending(new Error('WebSocket connection closed'));
  }

  private handleIsolateLifecycleEvent(streamId: unknown, event: unknown): void {
    if (streamId !== 'Isolate' || !event || typeof event !== 'object') return;
    const isolateEvent = event as {
      kind?: unknown;
      isolate?: { id?: unknown };
    };
    if (isolateEvent.kind !== 'IsolateExit') return;
    if (isolateEvent.isolate?.id === this.mainIsolateId) {
      this.mainIsolateId = null;
    }
  }

  private recordDiagnostic(event: VMServiceEvent): void {
    this.diagnosticEvents.push(event);
    if (this.diagnosticEvents.length > this.diagnosticLimit) {
      this.diagnosticEvents.splice(0, this.diagnosticEvents.length - this.diagnosticLimit);
    }
  }
}
