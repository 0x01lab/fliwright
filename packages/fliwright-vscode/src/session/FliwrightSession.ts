import * as vscode from 'vscode';
import { ServerSession } from './ServerSession.js';
import type { DeviceConnectionState } from '../types.js';
import { normalizeVmServiceUrl } from './VmServiceDiscovery.js';

export interface FliwrightSessionOptions {
  entry?: string;
  createDriver?: () => ServerSession;
}

export class FliwrightSession implements vscode.Disposable {

  private readonly onDidChangeStateEmitter = new vscode.EventEmitter<DeviceConnectionState>();
  readonly onDidChangeState = this.onDidChangeStateEmitter.event;

  private driver: ServerSession | undefined;
  private pausedDriver: ServerSession | undefined;
  private stateValue: DeviceConnectionState = { status: 'disconnected' };

  constructor(private readonly options: FliwrightSessionOptions = {}) {}

  get state(): DeviceConnectionState {
    return this.stateValue;
  }

  get connectedSession(): ServerSession {
    if (!this.driver || !isActiveConnectionState(this.stateValue)) {
      throw new Error('Connect to a Flutter VM Service before using this command.');
    }
    return this.driver;
  }

  get sessionId() { return this.driver?.sessionId; }
  get deviceId() { return this.driver?.identity?.deviceId; }

  notePausedApp(sessionId?: string): void {
    if (sessionId && this.driver?.sessionId === sessionId) this.pausedDriver = this.driver;
  }

  /** After a paused reset, probe the bridge before starting another test. */
  async ensureTestAppReady(): Promise<void> {
    const driver = this.pausedDriver;
    if (!driver || driver !== this.driver) return;
    await verifyBridge(driver);
    if (this.pausedDriver === driver) this.pausedDriver = undefined;
  }

  setRunning(label: string): DeviceConnectionState {
    const previous = this.stateValue;
    this.setState({ status: 'running', ...this.driver?.identity, sessionId: this.sessionId, startedAt: Date.now(), label });
    return previous;
  }

  finishRunning(previous: DeviceConnectionState): void {
    if (this.stateValue.status !== 'running') return;

    if (this.driver) {
      this.setState({ status: 'connected', ...this.driver.identity, sessionId: this.sessionId, connectedAt: Date.now() });
      return;
    }

    this.setState(previous.status === 'running' ? { status: 'disconnected' } : previous);
  }

  setRecording(): void {
    if (this.driver) {
      this.setState({ status: 'recording', ...this.driver.identity, sessionId: this.sessionId, startedAt: Date.now() });
    }
  }

  setScanning(label?: string, force = false): void {
    if (force || !isActiveConnectionState(this.stateValue)) {
      this.setState({ status: 'scanning', label });
    }
  }

  setConnectedIdle(): void {
    if (this.driver) {
      this.setState({ status: 'connected', ...this.driver.identity, sessionId: this.sessionId, connectedAt: Date.now() });
    }
  }

  async connect(inputUrl?: string, deviceId?: string, sessionId?: string, automatic = false): Promise<DeviceConnectionState> {
    const url = normalizeVmServiceUrl(inputUrl) ?? undefined;
    if (inputUrl && !url) throw new Error('Invalid VM Service URL.');
    await this.disconnect(false);
    this.setState({ status: 'connecting' });

    let driver: ServerSession | undefined;
    try {
      if (!this.options.createDriver && (!this.options.entry || !vscode.workspace.isTrusted)) throw new Error('Open a trusted workspace to connect.');
      driver = this.options.createDriver?.() ?? new ServerSession(
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd(), this.options.entry!,
      );
      if (automatic) await driver.connect(url, deviceId, sessionId, true);
      else await driver.connect(url, deviceId, sessionId);
      await verifyBridge(driver);
      this.driver = driver;
      const connectedState: DeviceConnectionState = {
        status: 'connected',
        ...driver.identity,
        sessionId: driver.sessionId,
        connectedAt: Date.now(),
      };
      this.setState(connectedState);
      return connectedState;
    } catch (error) {
      await driver?.dispose().catch(() => undefined);
      const message = appConnectionError(error).message;
      const errorState: DeviceConnectionState = { status: 'error', message };
      this.setState(errorState);
      return errorState;
    }
  }

  async disconnect(emit = true): Promise<void> {
    const current = this.driver;
    this.driver = undefined;
    this.pausedDriver = undefined;
    if (current) {
      await current.dispose().catch(() => undefined);
    }
    if (emit) {
      this.setState({ status: 'disconnected' });
    }
  }

  async verifyConnection(): Promise<boolean> {
    if (!this.driver || !isActiveConnectionState(this.stateValue)) return false;

    try {
      await this.driver.health();
      return true;
    } catch {
      return false;
    }
  }

  async markConnectionLost(message: string): Promise<void> {
    await this.disconnect(false);
    this.setState({ status: 'error', message });
  }

  dispose(): void {
    void this.disconnect(false);
    this.onDidChangeStateEmitter.dispose();
  }

  private setState(state: DeviceConnectionState): void {
    this.stateValue = state;
    this.onDidChangeStateEmitter.fire(state);
  }
}

async function verifyBridge(driver: ServerSession): Promise<void> {
  let handshake: { status?: string; compatible?: boolean; initialized?: boolean } | null;
  try {
    handshake = await driver.handshake() as typeof handshake;
  } catch (error) {
    if (error instanceof Error && /-32601|Unknown method|not registered/i.test(error.message)) {
      throw new Error('Fliwright bridge is not registered. Call FliwrightBridge.init() in the app entrypoint before connecting.');
    }
    throw appConnectionError(error);
  }
  if (handshake?.status !== 'ok' || handshake.compatible !== true || handshake.initialized !== true) {
    throw new Error('Fliwright bridge is not ready or uses an incompatible protocol. Initialize a compatible bridge before connecting.');
  }
}

function isDebuggerPaused(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'APP_DEBUGGER_PAUSED';
}

function appConnectionError(error: unknown): Error {
  if (isDebuggerPaused(error)) return new Error('Flutter is paused in the debugger. Choose Continue (F5), then retry the test.');
  return error instanceof Error ? error : new Error(String(error));
}

function isActiveConnectionState(state: DeviceConnectionState): boolean {
  return state.status === 'connected' || state.status === 'recording' || state.status === 'running';
}
