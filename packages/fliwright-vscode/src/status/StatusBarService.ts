import { activeRun, type SharedRun } from '@fliwright/client';
import { sharedRunLabel } from './sharedRun.js';
import * as vscode from 'vscode';
import type { DeviceConnectionState, RecordingSession, RunResult } from '../types.js';

export class StatusBarService implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private state: DeviceConnectionState = { status: 'disconnected' };
  private recording: RecordingSession = { status: 'idle', rawEventCount: 0, operationCount: 0 };
  private shared?: SharedRun;
  private lastRun: RunResult | undefined;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.command = 'fliwright.connect';
    this.update();
    this.item.show();
  }

  setConnectionState(state: DeviceConnectionState): void {
    this.state = state;
    this.update();
  }

  setRecording(session: RecordingSession): void {
    this.recording = session;
    this.update();
  }

  setRunResult(result: RunResult): void {
    this.shared = undefined;
    this.lastRun = result;
    this.update();
  }

  setSharedRun(run?: SharedRun): void {
    this.shared = run;
    this.lastRun = undefined;
    this.update();
  }

  dispose(): void {
    this.item.dispose();
  }

  private update(): void {
    this.item.tooltip = undefined;
    if (this.recording.status === 'recording') {
      this.item.text = `$(record) Fliwright: Recording ${this.recording.operationCount}`;
      this.item.command = 'fliwright.stopRecording';
      return;
    }
    if (this.state.status === 'running') {
      this.item.text = `$(loading~spin) Fliwright: Running ${this.state.label}`;
      this.item.command = 'fliwright.runWorkspaceTests';
      return;
    }
    if (this.shared) {
      const run = this.shared;
      const icon = activeRun(run) ? 'loading~spin' : run.state === 'completed' && !run.failed ? 'pass' : 'error';
      this.item.text = `$(${icon}) Fliwright: ${sharedRunLabel(run)}`;
      this.item.tooltip = [run.title, run.taskId, this.state.deviceName].filter(Boolean).join('\n');
      this.item.command = 'fliwright.openRunViewer';
      return;
    }
    if (this.lastRun) {
      this.item.text = this.lastRun.passed
        ? `$(pass) Fliwright: ${this.lastRun.passedTests}/${this.lastRun.totalTests} passed`
        : `$(error) Fliwright: ${this.lastRun.failedTests} failed`;
      this.item.command = 'fliwright.runWorkspaceTests';
      return;
    }
    if (this.state.status === 'connected') {
      this.item.text = '$(plug) Fliwright: Connected';
      this.item.command = 'fliwright.disconnect';
      return;
    }
    if (this.state.status === 'connecting') {
      this.item.text = '$(sync~spin) Fliwright: Connecting';
      return;
    }
    if (this.state.status === 'scanning') {
      this.item.text = '$(search~spin) Fliwright: Scanning';
      this.item.command = 'fliwright.discoverVmService';
      return;
    }
    this.item.text = '$(circle-slash) Fliwright: Disconnected';
    this.item.command = 'fliwright.connect';
  }
}
