import { TaskControl, type Authority, type ControlRequest } from './TaskControl.js';
import { CliJsonAdapter, captureDiscoveryScreenshot, dispatchDiscoveryAction, discoverInteractions, RobotExplorer, robotDirectory,
  ScenarioCoordinator, ScenarioPreparationError, ScenarioResolver, type FliwrightDriver, type RobotDevice } from '@fliwright/core';
import { z } from 'zod';
import { CliError } from '../CommandRegistry.js';
import { explorationAgent } from '../commands/exploration-agent.js';
import { discoveryWorkspace } from '../commands/discovery-access.js';
import { loadConfig } from '../config.js';
import { robotRequest, saveRobotRecord } from './RobotSession.js';
import type { ConnectionHost } from './ConnectionHost.js';

export async function robotDevice(driver: FliwrightDriver, cwd: string, name: string, isOwned: () => Promise<boolean>, homeRoute?: string): Promise<RobotDevice> {
  const config = await loadConfig(cwd);
  const scenario = new ScenarioResolver(config.scenarios ?? {}).resolve(name);
  if (scenario.layers.some(layer => layer.kind === 'navigation' && layer.route !== '/')) {
    throw new ScenarioPreparationError('Robot requires the home route as its scenario baseline.');
  }
  return {
    isOwned,
    async prepare() {
      await new ScenarioCoordinator(driver).apply(scenario, { mode: 'attach' });
      if (homeRoute) await driver.page.resetToHome({ homeRoute });
    },
    observe: capture => discoverInteractions((method, params) => driver.sendRequest(method, params), undefined, capture),
    capture: observation => captureDiscoveryScreenshot((method, params) => driver.sendRequest(method, params), observation),
    settle: () => driver.page.settle({ stableFrames: 2, throwOnTimeout: true }),
    dispatch: (target, action) => dispatchDiscoveryAction(driver, target, action),
  };
}

const command = z.object({ command: z.enum(['start', 'status', 'pause', 'resume', 'stop']), taskId: z.string().regex(/^[a-f0-9]{64}$/) });

export class RobotHost {
  private readonly controls = new Map<string, TaskControl>();
  get activeTaskIds() { return [...this.tasks].filter(([, task]) => !['completed', 'cancelled', 'failed'].includes(task.snapshot().state)).map(([id]) => id); }
  private readonly tasks = new Map<string, RobotExplorer>();
  private readonly running = new Set<Promise<void>>();
  private starting = false;
  private closing = false;

  constructor(private readonly cwd: string, private readonly sessionId: string, private readonly host: ConnectionHost) {}

  async request(message: Record<string, unknown>): Promise<ReturnType<RobotExplorer['snapshot']> & { sessionId: string }> {
    const request = command.parse(message);
    const { taskId } = request;
    let task = this.tasks.get(taskId);
    if (request.command === 'start') {
      if (this.busy) throw new CliError('SESSION_BUSY', 'This session already owns a Robot task.', 4);
      this.starting = true;
      try { task = await this.start(message, taskId); }
      finally { this.starting = false; }
    } else if (task && task.snapshot().mode !== message.mode) {
      throw new CliError('TASK_UNAVAILABLE', 'Task is unavailable in this mode.', 4);
    } else if (task && request.command !== 'status') {
      if (this.controls.has(taskId)) throw new CliError('CONTROL_REQUIRED', 'Use the shared server to control this task.', 4);
      task.control(request.command);
    }
    const control = this.controls.get(taskId);
    if (control && message.control) {
      const value = await control.request(message.control as ControlRequest);
      return { ...value, sessionId: this.sessionId } as ReturnType<RobotExplorer['snapshot']> & { sessionId: string };
    }
    if (!task) throw new CliError('TASK_UNAVAILABLE', 'Task is unavailable in this session.', 4);
    return { sessionId: this.sessionId, ...task.snapshot() };
  }

  private async start(message: Record<string, unknown>, taskId: string) {
    const input = robotRequest.parse(message.input);
    const signature = z.string().regex(/^[a-f0-9]{64}$/).parse(message.signature);
    const workspace = await discoveryWorkspace(this.cwd, input);
    const directory = await robotDirectory(workspace);
    if (directory !== message.directory) throw new CliError('WORKSPACE_CHANGED', 'Worktree changed before Robot startup.', 4);
    if (this.closing) throw new CliError('SESSION_CLOSED', 'Session is closing.', 4);
    const adapter = explorationAgent(input, input.strategy !== 'robot');
    const explorer = new RobotExplorer(taskId, workspace, input, adapter && new CliJsonAdapter(adapter));
    const persist = () => saveRobotRecord(directory, { signature, sessionId: this.sessionId, snapshot: explorer.snapshot() });
    if (message.authority) {
      const authority = message.authority as Authority;
      const control = new TaskControl(explorer, authority, directory);
      await control.persist();
      this.controls.set(taskId, control);
      const expiry = setTimeout(() => explorer.control('stop'), Math.max(0, Date.parse(authority.expiresAt) - Date.now()));
      expiry.unref();
    }
    await persist();
    if (this.closing) explorer.control('stop');
    this.tasks.set(taskId, explorer);
    const work = explorer.run((signal, execute) => this.host.runLeased(signal, async (driver, isOwned) => {
      const device = await robotDevice(driver, this.cwd, input.scenario, isOwned, input.homeRoute);
      return execute(device);
    }), persist).finally(() => { this.running.delete(work); });
    this.running.add(work);
    void work.catch(() => this.tasks.delete(taskId));
    return explorer;
  }

  get busy() { return this.starting || this.running.size > 0; }

  async close() {
    this.closing = true;
    for (const task of this.tasks.values()) task.control('stop');
    await Promise.allSettled(this.running);
  }
}
