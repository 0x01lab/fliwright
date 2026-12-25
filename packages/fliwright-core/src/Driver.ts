import { join } from 'node:path';
import { resolveFliwrightCacheRoot } from './runArtifacts.js';
import { Page } from './Page.js';
import { AppInstance } from './AppInstance.js';
import { DesignQaClient } from './DesignQaClient.js';
import { StorageManager } from './StorageManager.js';
import { WebSocketMockManager } from './WebSocketMockManager.js';
import { PluginRegistry } from './PluginRegistry.js';
import { VMServiceConnector } from './VMServiceConnector.js';
import type { MockWebSocket } from './VMServiceConnector.js';
import type { FliwrightPlugin } from './interfaces/Plugin.js';
import type { StateAdapter } from './interfaces/StateAdapter.js';
import type { MockAdapter } from './interfaces/MockAdapter.js';
import type { FinderStrategy } from './interfaces/FinderStrategy.js';
import type { HealingStrategy } from './interfaces/HealingStrategy.js';
import { MockManager } from './MockManager.js';
import { RecorderController } from './RecorderController.js';
import { SelfHealingEngine } from './SelfHealingEngine.js';
import { SnapshotStore } from './SnapshotStore.js';
import { MultiDimensionalHealingStrategy } from './strategies/MultiDimensionalHealingStrategy.js';
import type { TestResult, VMServiceEvent } from './types.js';

export interface DriverOptions { plugins?: FliwrightPlugin[]; cacheRoot?: string; projectRoot?: string; }

export class FliwrightDriver {
  private registry = new PluginRegistry();
  private connector = new VMServiceConnector();
  private _page: Page | null = null;
  private _app: AppInstance | null = null;
  private _designQa: DesignQaClient | null = null;
  private _mock: MockManager | null = null;
  private _storage: StorageManager | null = null;
  private _websocketMock: WebSocketMockManager | null = null;
  private _healing: SelfHealingEngine | null = null;
  private _recorder: RecorderController | null = null;
  private _sdkVersion: string | null = null;
  private _bridgeProtocolVersion: number | null = null;

  /** Dart/Flutter SDK version reported by the bridge handshake, or null if not yet connected. */
  get connected(): boolean { return this.connector.connected; }
  get operatingSystem(): string | undefined { return this.connector.operatingSystem; }

  get sdkVersion(): string | null { return this._sdkVersion; }

  get bridgeProtocolVersion(): number | null { return this._bridgeProtocolVersion; }

  get mock(): MockManager {
    if (!this._mock) {
      this._mock = new MockManager((method, params) => this.connector.sendRequest(method, params));
    }
    return this._mock;
  }

  get healing(): SelfHealingEngine {
    if (!this._healing) {
      this._healing = new SelfHealingEngine(
        new SnapshotStore(join(resolveFliwrightCacheRoot(this.options), 'healing')),
        new MultiDimensionalHealingStrategy(),
      );
    }
    return this._healing;
  }

  get recorder(): RecorderController {
    if (!this._recorder) {
      this._recorder = new RecorderController(
        (method, params) => this.connector.sendRequest(method, params),
        (callback) => this.connector.onEvent(callback),
      );
    }
    return this._recorder;
  }

  get state(): StateAdapter {
    return this.registry.getStateAdapter('riverpod');
  }

  constructor(private readonly options: DriverOptions = {}) {
    for (const plugin of options.plugins ?? []) { this.registry.register(plugin); }
  }

  get page(): Page {
    if (!this._page) {
      this._page = new Page((method, params) => this.connector.sendRequest(method, params));
    }
    return this._page;
  }

  get app(): AppInstance {
    if (!this._app) {
      this._app = new AppInstance((method, params) => this.connector.sendRequest(method, params));
    }
    return this._app;
  }

  get designQa(): DesignQaClient {
    if (!this._designQa) {
      this._designQa = new DesignQaClient((method, params) => this.connector.sendRequest(method, params));
    }
    return this._designQa;
  }

  /**
   * Storage controller for the optional `ext.fliwright.storage.reset` bridge
   * extension (determinism Gap C). Degrades to `status: 'unsupported'` when the
   * extension is absent.
   */
  get storage(): StorageManager {
    if (!this._storage) {
      this._storage = new StorageManager((method, params) => this.connector.sendRequest(method, params));
    }
    return this._storage;
  }

  /** Controls the optional app-provided WebSocket mock delegate. */
  get websocketMock(): WebSocketMockManager {
    if (!this._websocketMock) {
      this._websocketMock = new WebSocketMockManager((method, params) => this.connector.sendRequest(method, params));
    }
    return this._websocketMock;
  }

  async connect(vmServiceUrl: string): Promise<void> {
    await this.connector.connect(vmServiceUrl);
    await this.registry.initAll(
      (method, params) => this.connector.sendRequest(method, params),
      this.connector,
    );
    this._sdkVersion = null;
    this._bridgeProtocolVersion = null;
    // Version metadata is optional on older bridges.
    try {
      const handshake = await this.connector.sendRequest('ext.fliwright.handshake', {
        protocolVersion: '2',
      }) as { dartSdkVersion?: string; protocolVersion?: number };
      this._sdkVersion = handshake?.dartSdkVersion ?? null;
      this._bridgeProtocolVersion = typeof handshake?.protocolVersion === 'number' ? handshake.protocolVersion : null;
    } catch { /* handshake not supported by older bridges — ignore */ }
  }

  async attachMockConnector(mockWS: MockWebSocket): Promise<void> {
    this.connector.attachMock(mockWS);
    await this.registry.initAll(
      (method, params) => this.connector.sendRequest(method, params),
      this.connector,
    );
  }

  sendRequest(method: string, params?: Record<string, unknown>): Promise<unknown> { return this.connector.sendRequest(method, params); }

  reloadSources(): Promise<unknown> { return this.connector.reloadSources(); }

  listenToDiagnostics(streamIds = ['Logging', 'Stdout', 'Stderr', 'Isolate']): Promise<void> {
    return this.connector.listenToStreams(streamIds);
  }

  getDiagnostics(options?: { limit?: number; kinds?: string[]; streams?: string[] }): VMServiceEvent[] {
    return this.connector.getDiagnostics(options);
  }

  clearDiagnostics(): void { this.connector.clearDiagnostics(); }

  getStateAdapter(name: string): StateAdapter { return this.registry.getStateAdapter(name); }
  getMockAdapter(name: string): MockAdapter { return this.registry.getMockAdapter(name); }
  getFinderStrategy(name: string): FinderStrategy { return this.registry.getFinderStrategy(name); }
  getHealingStrategy(name: string): HealingStrategy { return this.registry.getHealingStrategy(name); }

  async notifyTestStart(testName: string): Promise<void> { await this.registry.notifyTestStart(testName); }
  async notifyTestEnd(testName: string, result: TestResult): Promise<void> { await this.registry.notifyTestEnd(testName, result); }

  /** Canceling cleanup releases owned transports even if a plugin never settles. */
  async dispose(options: { signal?: AbortSignal } = {}): Promise<void> {
    const { signal } = options;
    try {
      await waitForDisposal(this.registry.disposeAll(), signal);
    } finally {
      try {
        await waitForDisposal(this._mock?.stopServer({ signal }) ?? Promise.resolve(), signal);
      } finally {
        this.connector.disconnect({ force: signal?.aborted });
      }
    }
  }
}

async function waitForDisposal(work: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return work;
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason ?? new Error('Driver cleanup cancelled.'));
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally { if (onAbort) signal.removeEventListener('abort', onAbort); }
}
