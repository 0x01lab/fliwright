import * as vscode from 'vscode';
import { EndpointLeaseManager, FliwrightDriver } from '@fliwright/core';
import { riverpodPlugin } from '@fliwright/plugin-riverpod';
import { resolveProjectConfig } from '@fliwright/cli';
import type { DeviceConnectionState } from '../types.js';
import { resolveVmServiceUrl } from './VmServiceDiscovery.js';

export interface FliwrightSessionOptions {
  createDriver?: () => FliwrightDriver;
}

export class FliwrightSession implements vscode.Disposable {
  private readonly endpointLeases = new EndpointLeaseManager();
  private readonly onDidChangeStateEmitter = new vscode.EventEmitter<DeviceConnectionState>();
  readonly onDidChangeState = this.onDidChangeStateEmitter.event;

  private driver: FliwrightDriver | undefined;
  private stateValue: DeviceConnectionState = { status: 'disconnected' };

  constructor(private readonly options: FliwrightSessionOptions = {}) {}

  get state(): DeviceConnectionState {
    return this.stateValue;
  }

  get connectedDriver(): FliwrightDriver {
    if (!this.driver || !isActiveConnectionState(this.stateValue)) {
      throw new Error('Connect to a Flutter VM Service before using this command.');
    }
    return this.driver;
  }

  get currentUrl(): string | undefined {
    return 'url' in this.stateValue ? this.stateValue.url : undefined;
  }

  /** Capture the exact driver before a run in case the editor reconnects during execution. */
  captureAttachedApp(): { url: string; resetToHome(homeRoute: string): Promise<void> } | undefined {
    const driver = this.driver;
    const url = this.currentUrl;
    if (!driver || !url || !isActiveConnectionState(this.stateValue)) return;

    return { url, resetToHome: async homeRoute => {
      if (this.driver !== driver) return;
      const lease = await this.endpointLeases.acquire(url, { signal: AbortSignal.timeout(5000) });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (this.driver !== driver) return;
        await lease.run(() => Promise.race([
          driver.page.resetToHome({ homeRoute }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('App home reset timed out.')), 8000);
          }),
        ]));
      } finally {
        clearTimeout(timer);
        await lease.release();
      }
    } };
  }

  setRunning(label: string): DeviceConnectionState {
    const previous = this.stateValue;
    this.setState({ status: 'running', url: this.currentUrl, startedAt: Date.now(), label });
    return previous;
  }

  finishRunning(previous: DeviceConnectionState): void {
    if (this.stateValue.status !== 'running') return;

    const url = this.currentUrl;
    if (this.driver && url) {
      this.setState({ status: 'connected', url, connectedAt: Date.now() });
      return;
    }

    this.setState(previous.status === 'running' ? { status: 'disconnected' } : previous);
  }

  setRecording(): void {
    const url = this.currentUrl;
    if (url) {
      this.setState({ status: 'recording', url, startedAt: Date.now() });
    }
  }

  setScanning(label?: string, force = false): void {
    if (force || !isActiveConnectionState(this.stateValue)) {
      this.setState({ status: 'scanning', label });
    }
  }

  setConnectedIdle(): void {
    const url = this.currentUrl;
    if (this.driver && url) {
      this.setState({ status: 'connected', url, connectedAt: Date.now() });
    }
  }

  async connect(inputUrl?: string): Promise<DeviceConnectionState> {
    const url = await resolveVmServiceUrl({ userInput: inputUrl });
    if (!url) {
      const errorState: DeviceConnectionState = {
        status: 'error',
        message: 'No VM Service URL configured or discovered.',
      };
      this.setState(errorState);
      return errorState;
    }

    await this.disconnect(false);
    this.setState({ status: 'connecting', url });

    let driver: FliwrightDriver | undefined;
    try {
      driver = this.options.createDriver?.() ?? new FliwrightDriver({
        plugins: [riverpodPlugin()],
        cacheRoot: (await resolveProjectConfig(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd())).cacheRoot,
      });
      await driver.connect(url);
      let handshake: { status?: string; compatible?: boolean; initialized?: boolean } | null;
      try {
        handshake = await driver.sendRequest('ext.fliwright.handshake', { protocolVersion: '2' }) as typeof handshake;
      } catch (error) {
        if (error instanceof Error && /-32601|Unknown method|not registered/i.test(error.message)) {
          throw new Error('Fliwright bridge is not registered. Call FliwrightBridge.init() in the app entrypoint before connecting.');
        }
        throw error;
      }
      if (handshake?.status !== 'ok' || handshake.compatible !== true || handshake.initialized !== true) {
        throw new Error('Fliwright bridge is not ready or uses an incompatible protocol. Initialize a compatible bridge before connecting.');
      }
      this.driver = driver;
      const connectedState: DeviceConnectionState = {
        status: 'connected',
        url,
        connectedAt: Date.now(),
      };
      this.setState(connectedState);
      return connectedState;
    } catch (error) {
      await driver?.dispose().catch(() => undefined);
      const message = error instanceof Error ? error.message : String(error);
      const errorState: DeviceConnectionState = { status: 'error', url, message };
      this.setState(errorState);
      return errorState;
    }
  }

  async disconnect(emit = true): Promise<void> {
    const current = this.driver;
    this.driver = undefined;
    if (current) {
      await current.dispose();
    }
    if (emit) {
      this.setState({ status: 'disconnected' });
    }
  }

  async verifyConnection(): Promise<boolean> {
    if (!this.driver || !isActiveConnectionState(this.stateValue)) return false;

    try {
      await this.driver.sendRequest('getVM');
      return true;
    } catch {
      return false;
    }
  }

  async markConnectionLost(message: string): Promise<void> {
    const url = this.currentUrl;
    await this.disconnect(false);
    this.setState({ status: 'error', url, message });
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

function isActiveConnectionState(state: DeviceConnectionState): boolean {
  return state.status === 'connected' || state.status === 'recording' || state.status === 'running';
}
