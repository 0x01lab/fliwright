import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CliError } from '../CommandRegistry.js';

export interface Authority { projectId: string; instanceId: string; descriptor: string; handle?: string; grantId?: string; expiresAt: string }
export interface ControlRequest extends Authority {
  method: string;
  operationId?: string;
  expectedEpoch?: number;
  runId: string;
}
const commands = new Map([['task.pause', 'pause'], ['task.resume', 'resume'], ['task.cancel', 'stop']] as const);
const terminal = new Set(['completed', 'failed', 'cancelled', 'lost']);
function reject(code: string): never { throw new CliError(code, code, 4); }

/** A worker serializes ownership changes and persists intent before invoking a control. */
interface ControlledTask {
  snapshot(): { taskId: string; runId: string; seq: number; state: string };
  control(action: 'pause' | 'resume' | 'stop', operationId?: string): unknown;
  finish?(operationId: string): Promise<void>;
}
export class TaskControl {
  private owner?: string;
  private epoch = 1;
  private queue = Promise.resolve();
  private receipts = new Map<string, { signature: string; result?: object }>();
  private instanceId: string;
  private path: string;
  constructor(private task: ControlledTask, private authority: Authority, directory: string) {
    this.instanceId = authority.instanceId;
    this.owner = authority.handle;
    this.path = join(directory, `${task.snapshot().taskId}.control.json`);
  }
  async persist() {
    const value = { projectId: this.authority.projectId, descriptor: this.authority.descriptor, epoch: this.epoch, owner: this.owner, instanceId: this.instanceId, receipts: [...this.receipts] };
    await writeFile(`${this.path}.tmp`, JSON.stringify(value), { mode: 0o600 });
    await rename(`${this.path}.tmp`, this.path);
  }
  request(input: ControlRequest): Promise<object> {
    const result = this.queue.then(() => this.apply(input));
    this.queue = result.then(() => {}, () => {});
    return result;
  }
  private snapshot(handle?: string) {
    const snapshot = this.task.snapshot();
    const allowedActions = terminal.has(snapshot.state) || snapshot.state === 'stopping' || !handle ? [] :
      this.owner === handle ? [this.task.finish ? 'recording.finish' : snapshot.state === 'paused' ? 'task.resume' : 'task.pause', 'task.cancel', 'task.release'] : this.owner ? [] : ['task.claim'];
    return { ...snapshot, seq: snapshot.seq + this.epoch - 1, controlEpoch: this.epoch, allowedActions };
  }
  private async apply(input: ControlRequest) {
    const { instanceId, handle, method, operationId, runId, expectedEpoch } = input;
    if (input.projectId !== this.authority.projectId || input.descriptor !== this.authority.descriptor) reject('TRUST_REQUIRED');
    if (runId !== this.task.snapshot().runId) reject('RUN_MISMATCH');
    const descriptor = JSON.parse(await readFile(this.authority.descriptor, 'utf8'));
    if (descriptor.instanceId !== instanceId) reject('STALE_CONTROL');
    if (this.instanceId !== instanceId) {
      this.instanceId = instanceId;
      this.owner = undefined;
      this.epoch++;
      await this.persist();
    }
    if (method === 'disconnect' || method === 'revoke') {
      if (method === 'revoke' && input.grantId === this.authority.grantId) await this.task.control('stop');
      if (handle && handle === this.owner) { this.owner = undefined; this.epoch++; await this.persist(); }
      return this.snapshot();
    }
    if (method === 'task.snapshot') return this.snapshot(handle);
    if (!operationId || !handle || Date.parse(input.expiresAt) <= Date.now()) reject('TRUST_REQUIRED');
    const signature = JSON.stringify([method, runId, expectedEpoch]);
    const receipt = this.receipts.get(operationId);
    if (receipt) {
      if (receipt.signature !== signature) reject('REQUEST_CONFLICT');
      if (!receipt.result) reject('OUTCOME_UNKNOWN');
      return { ...receipt.result, allowedActions: this.snapshot(handle).allowedActions };
    }
    if (this.epoch !== expectedEpoch) reject('STALE_CONTROL');
    if (method === 'task.claim' ? this.owner : this.owner !== handle) reject('CONTROL_BUSY');
    if (!this.snapshot(handle).allowedActions.includes(method)) reject('ACTION_UNAVAILABLE');
    this.receipts.set(operationId, { signature });
    await this.persist();
    if (method === 'task.claim' || method === 'task.release') {
      this.owner = method === 'task.claim' ? handle : undefined;
      this.epoch++;
    } else if (method === 'recording.finish') await this.task.finish!(operationId);
    else await this.task.control(commands.get(method as 'task.pause' | 'task.resume' | 'task.cancel')!, operationId);
    const result = this.snapshot(handle);
    this.receipts.set(operationId, { signature, result });
    await this.persist();
    return result;
  }
}
