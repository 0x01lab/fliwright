import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { DaemonMessage, DaemonTransport } from './DaemonTransport.js';

export function parseDaemonLines(line: string): DaemonMessage[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const messages: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    return messages.filter((item): item is DaemonMessage => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
      if ('params' in item && (!item.params || typeof item.params !== 'object' || Array.isArray(item.params))) return false;
      return 'id' in item || ('event' in item && typeof item.event === 'string');
    });
  } catch {
    return [];
  }
}

export interface SubprocessDaemonTransportOptions {
  flutterBin?: string;
  cwd?: string;
  extraArgs?: string[];
  env?: NodeJS.ProcessEnv;
  onOutput?: (source: 'stdout' | 'stderr', line: string) => void;
  onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
}

export class SubprocessDaemonTransport implements DaemonTransport {
  private child?: ChildProcessWithoutNullStreams;
  private buffer = '';
  private seq = 0;
  private readonly pending = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
  }>();
  private readonly listeners = new Set<(message: DaemonMessage) => void>();

  constructor(private readonly opts: SubprocessDaemonTransportOptions = {}) {}

  private connected = false;
  private starting?: { resolve: (value: unknown) => void; reject: (error: unknown) => void };
  private stderr = '';
  private startingApp?: Record<string, unknown>;
  private closing?: Promise<void>;
  private exited?: Promise<void>;

  async connect(): Promise<void> { this.connected = true; }

  private launch(params: Record<string, unknown>): Promise<unknown> {
    if (this.child) throw new Error('A managed Flutter app is already running.');
    if (params.mode === 'drive') throw new Error('Managed VM Service launch uses flutter run; drive mode is not supported.');
    const bin = this.opts.flutterBin ?? 'flutter';
    const args = ['run', '--machine', '-d', String(params.deviceId), '-t', String(params.target ?? 'lib/main.dart'),
      ...(Array.isArray(params.flutterArgs) ? params.flutterArgs.map(String) : []), ...(this.opts.extraArgs ?? [])];
    this.stderr = ''; this.buffer = ''; this.startingApp = undefined;
    return new Promise((resolve, reject) => {
      this.starting = { resolve, reject };
      const child = spawn(bin, args, { cwd: typeof params.projectId === 'string' ? params.projectId : this.opts.cwd,
        env: this.opts.env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
      this.child = child;
      // Node emits exit before the final stdout/stderr chunks. A log consumer needs
      // the streams drained before it publishes the terminal state and clears redactions.
      const finished = this.opts.onOutput ? 'close' : 'exit';
      this.exited = new Promise(resolve => { child.once(finished, () => resolve()); });
      if (this.opts.onOutput) {
        child.once('exit', () => {
          // A descendant can inherit a pipe and keep it open after Flutter exits.
          const timeout = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 1000);
          timeout.unref();
          child.once('close', () => clearTimeout(timeout));
        });
      }
      child.stdin.on('error', error => this.rejectAll(error));
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        this.buffer += chunk;
        let nl: number;
        while ((nl = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, nl); this.buffer = this.buffer.slice(nl + 1);
          const messages = parseDaemonLines(line);
          if (!messages.length && !/^\s*\[?\s*\{/.test(line)) this.opts.onOutput?.('stdout', line);
          for (const message of messages) this.dispatch(message);
        }
      });
      let pendingError = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        this.stderr = (this.stderr + chunk).slice(-8192);
        if (!this.opts.onOutput) return;
        const lines = (pendingError + chunk).split(/\r\n?|\n/);
        pendingError = lines.pop()!.slice(0, 65536);
        for (const line of lines) this.opts.onOutput('stderr', line);
      });
      child.stderr.on('end', () => { if (pendingError) this.opts.onOutput?.('stderr', pendingError); });
      child.stdout.on('end', () => {
        if (this.buffer && !/^\s*\[?\s*\{/.test(this.buffer)) this.opts.onOutput?.('stdout', this.buffer);
      });
      child.on('error', (error) => this.rejectAll(new Error(`Failed to start ${bin} run --machine: ${error.message}`)));
      child.once(finished, (code, signal) => {
        if (this.child === child) {
          this.child = undefined;
          this.opts.onExit?.(code, signal);
          this.rejectAll(new Error(`flutter run --machine exited with code ${code ?? 'null'} signal ${signal ?? 'null'}${this.stderr ? `: ${this.stderr}` : ''}`));
        }
      });
    });
  }

  request<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!this.connected) throw new Error('SubprocessDaemonTransport is not connected');
    // app.start is the controller's launch abstraction. Flutter itself launches
    // through run --machine and emits app.start; it has no app.start RPC.
    if (method === 'app.start') return this.launch(params) as Promise<T>;
    if (!this.child) throw new Error('No managed Flutter app is running');
    const id = this.seq++;
    const line = `${JSON.stringify([{ id, method, params }])}\n`;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.child?.stdin.write(line, (error) => {
        if (!error) return;
        this.pending.delete(id); reject(error);
      });
    });
  }

  onEvent(handler: (message: DaemonMessage) => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  dispose(options: { keepAppAlive?: boolean } = {}): Promise<void> {
    return this.closing ??= this.close(options);
  }

  private async close(options: { keepAppAlive?: boolean }): Promise<void> {
    // Flutter assigns the app ID before the build. Cancellation can arrive before
    // app.started, while the controller is still waiting for a process handle.
    const appId = this.startingApp?.appId;
    if (this.child && this.starting && typeof appId === 'string' && !options.keepAppAlive) {
      let timeout: NodeJS.Timeout | undefined;
      try {
        await Promise.race([this.request('app.stop', { appId }), new Promise<void>(resolve => {
          timeout = setTimeout(resolve, 5000);
        })]);
      } catch { /* A stopped Flutter tool can close the pipe before acknowledging. */ }
      finally { clearTimeout(timeout); }
    }
    const child = this.child;
    this.child = undefined;
    this.rejectAll(new Error('SubprocessDaemonTransport disposed'));
    this.connected = false;
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const wait = async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([this.exited!.then(() => true), new Promise<boolean>(resolve => {
            timer = setTimeout(() => resolve(false), 2000);
          })]);
        } finally { clearTimeout(timer); }
      };
      if (options.keepAppAlive) {
        child.stdin.end();
        if (await wait()) return;
      }
      if (child.exitCode === null && child.signalCode === null) {
        const terminate = (signal: NodeJS.Signals) => { try { process.kill(process.platform === 'win32' ? child.pid! : -child.pid!, signal); } catch {} };
        terminate('SIGTERM');
        if (!await wait()) {
          terminate('SIGKILL');
          if (!await wait()) throw new Error('Owned Flutter process termination could not be confirmed.');
        }
      }
    }
    if (child && this.opts.onOutput) await this.exited;
    this.buffer = '';
  }

  private dispatch(message: DaemonMessage): void {
    if (message.id !== undefined && (message.result !== undefined || message.error !== undefined)) {
      const id = Number(message.id);
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      if (message.error) pending.reject(new Error(typeof message.error === 'string' ? message.error : message.error.message));
      else pending.resolve(message.result);
      return;
    }

    if (message.event === 'app.start' && this.starting) this.startingApp = message.params;
    if (message.event === 'app.started' && this.starting && message.params?.appId === this.startingApp?.appId) {
      this.starting.resolve(this.startingApp); this.starting = undefined;
    }
    if (message.event === 'app.stop' && this.starting) this.rejectAll(new Error(`Flutter app stopped during startup: ${JSON.stringify(message.params)}${this.stderr}`));
    if (message.event === 'app.log' && message.params?.error) this.stderr = (this.stderr + String(message.params.log ?? '')).slice(-8192);
    if (message.event) {
      for (const listener of this.listeners) listener(message);
    }
  }

  private rejectAll(error: unknown): void {
    this.starting?.reject(error); this.starting = undefined;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}
