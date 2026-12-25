/** Monitor the shared TDD runtime and retain control only while its panel is open. */
import * as vscode from 'vscode';
import { TddLoopPanel } from './TddLoopPanel.js';
import type { TddLoopStatusSource } from './TddLoopStatusSource.js';
import { toTddLoopViewModel } from './TddLoopViewModel.js';
import type { TddLoopSnapshot } from './TddLoopViewModel.js';

/** Commands contributed by this controller. */
export const TDD_LOOP_OPEN_COMMAND = 'fliwright.openTddLoop';
export const TDD_LOOP_REFRESH_COMMAND = 'fliwright.refreshTddLoop';
/** Opt-in take-over command (design principle 4 — opt-in, never the default). */
export const TDD_LOOP_TAKE_OVER_COMMAND = 'fliwright.tddTakeOver';

/** Configuration key gating the take-over command. */
export const TDD_LOOP_TAKE_OVER_ENABLED_CONFIG = 'tddTakeOverEnabled';

/** Auto-refresh interval (ms). */
const DEFAULT_AUTO_REFRESH_MS = 3000;

export interface TddLoopControllerOptions {
  /** Auto-refresh poll interval. Defaults to 3s. */
  autoRefreshMs?: number;
}

/**
 * Manages the TDD Loop monitor lifecycle. Constructed once in `activate`; disposed with the
 * extension context. Kept dependency-injected (source + extension URI) for hermetic testing.
 */
export class TddLoopController implements vscode.Disposable {
  private readonly panel: TddLoopPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly autoRefreshMs: number;
  private poll: ReturnType<typeof setInterval> | undefined;
  private takeOverArmed = false;

  constructor(
    private readonly source: TddLoopStatusSource,
    extensionUri: vscode.Uri | undefined,
    options: TddLoopControllerOptions = {},
  ) {
    this.autoRefreshMs = options.autoRefreshMs ?? DEFAULT_AUTO_REFRESH_MS;
    this.panel = new TddLoopPanel(extensionUri, {
      onClose: () => this.stopMonitoring(),
      onRefresh: async () => { await this.refresh(); },
    });
  }

  /** Register all TDD Loop commands. Returns disposables (caller pushes into subscriptions). */
  registerCommands(): vscode.Disposable[] {
    return [
      vscode.commands.registerCommand(TDD_LOOP_OPEN_COMMAND, async () => {
        const snapshot = await this.refresh();
        this.panel.open(snapshot);
        this.startAutoRefresh();
      }),
      vscode.commands.registerCommand(TDD_LOOP_REFRESH_COMMAND, async () => {
        const snapshot = await this.refresh();
        this.panel.update(snapshot);
      }),
      vscode.commands.registerCommand(TDD_LOOP_TAKE_OVER_COMMAND, async () => {
        if (!this.isTakeOverEnabled()) {
          await vscode.window.showInformationMessage(
            'TDD take-over requests are off by default to respect single-driver ownership. Enable "Fliwright › Tdd Take Over Enabled" in settings, then run this command again.',
          );
          return;
        }
        if (!this.source.takeOver) return;
        const snapshot = await this.refresh();
        if (!snapshot) throw new Error('Open a single active TDD session before taking control.');
        this.panel.open(snapshot);
        this.startAutoRefresh();
        const choice = await vscode.window.showWarningMessage(
          'Request TDD loop take-over?',
          { modal: true, detail: 'Other clients will need to wait until this editor releases control before changing the loop.' },
          'Request take-over',
        );
        if (choice !== 'Request take-over') return;
        if (!this.poll) return;
        await this.source.takeOver();
        if (!this.poll) { this.source.release?.(); return; }
        this.takeOverArmed = true;
        // No local driver is created here. The actual hand-off is owned by the CLI runtime side.
        await vscode.commands.executeCommand('fliwright.refreshTddLoop');
      }),
    ];
  }

  /** Read the source once, push to the panel, and return the snapshot. */
  async refresh(): Promise<TddLoopSnapshot | undefined> {
    const snapshot = await this.source.read().catch(()=>undefined);
    this.panel.update(snapshot);
    return snapshot;
  }

  /** Start the auto-refresh poll. Idempotent. */
  startAutoRefresh(): void {
    if (this.poll) return;
    this.poll = setInterval(() => {
      void this.refresh();
    }, this.autoRefreshMs);
  }

  /** Whether the take-over command should be enabled (gated by a setting). Exposed for tests. */
  isTakeOverEnabled(): boolean {
    const cfg = vscode.workspace.getConfiguration('fliwright');
    return Boolean(cfg.get<boolean>(TDD_LOOP_TAKE_OVER_ENABLED_CONFIG));
  }

  /** Whether a take-over request has been armed (for tests / status). Resets on panel close. */
  isTakeOverArmed(): boolean {
    return this.takeOverArmed;
  }

  /** Exposed so the host can render a snapshot for the open command without a second read. */
  toViewModel(snapshot: TddLoopSnapshot | undefined) {
    return toTddLoopViewModel(snapshot);
  }

  private stopMonitoring(): void {
    this.takeOverArmed = false;
    this.source.release?.();
    if (this.poll) {
      clearInterval(this.poll);
      this.poll = undefined;
    }
  }

  dispose(): void {
    this.stopMonitoring();
    this.source.dispose?.();
    this.panel.dispose();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
