import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { connectServer, openProject } from '@fliwright/client';

interface Task {
  kind: string;
  taskId: string;
  runId: string;
  scenario: string;
  steps: number;
  state: string;
  controlEpoch: number;
  allowedActions: string[];
}
export async function showExploreTasks(extension: string, cwd?: string) {
  if (!cwd || !vscode.workspace.isTrusted) {
    await vscode.window.showWarningMessage('Open a trusted Fliwright workspace to inspect Explore tasks.');
    return;
  }
  const { client } = (await connectServer(join(extension, 'dist/local/dist/session/server.js')))!;
  try {
    const projectHandle = await openProject(client, cwd, 'blackbox', ['observe'], 'List Explore tasks');
    const tasks: Task[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.call<{ items: Task[]; nextCursor?: string }>('task.list', { projectHandle, cursor });
      tasks.push(...page.items.filter(task => ['explore','replay'].includes(task.kind)));
      cursor = page.nextCursor;
    } while (cursor);
    if (!tasks.length) { await vscode.window.showInformationMessage('No blackbox Explore tasks in this workspace.'); return; }
    const selected = await vscode.window.showQuickPick(tasks.reverse().map(task => ({
      label: task.scenario, description: `${task.state} · ${task.steps} steps`, detail: task.taskId, task,
    })), { title: 'Fliwright Explore tasks' });
    if (!selected) return;
    const { taskId, runId } = selected.task;
    const current = await client.call<Task>('task.snapshot', { projectHandle, taskId, runId });
    const choices = ['completed', 'cancelled', 'failed', 'lost', 'stopping'].includes(current.state) ? [] :
      [current.state === 'paused' ? 'Resume' : 'Pause', 'Cancel task'];
    const action = await vscode.window.showInformationMessage(`${current.scenario} · ${current.state} · ${current.steps} steps`, ...choices);
    if (!action) return;
    const handle = await openProject(client, cwd, 'blackbox', ['observe', 'control'], `${action} ${taskId}`);
    const ref = { projectHandle: handle, taskId, runId };
    const claim = await client.call<Task>('task.claim', { ...ref, expectedEpoch: current.controlEpoch, operationId: randomUUID() });
    const method = action === 'Cancel task' ? 'task.cancel' : action === 'Resume' ? 'task.resume' : 'task.pause';
    const result = await client.call<Task>(method, { ...ref, expectedEpoch: claim.controlEpoch, operationId: randomUUID() });
    await client.call('project.close', { projectHandle: handle });
    void vscode.window.showInformationMessage(`Explore task ${result.state}`);
  } finally { client.close(); }
}
