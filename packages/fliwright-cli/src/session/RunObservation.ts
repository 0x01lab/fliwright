import type { Progress } from './ProjectExecution.js';

type Step = {
  id: string;
  testId: string;
  title: string;
  attemptId?: string;
  action?: string;
  target?: string;
  status: string;
  startedAt?: string;
  endedAt?: string;
};

export interface RunObservation {
  revision: number;
  deviceId?: string;
  steps: Step[];
  truncated: boolean;
  passed: number;
  failed: number;
  skipped: number;
  total: number;
}

/** One bounded projection per worker operation. Never forward process output or diagnostic messages. */
export class RunObserver {
  private readonly cases = new Map<string, string>();
  readonly snapshot: RunObservation = {
    revision: 0, steps: [], truncated: false, passed: 0, failed: 0, skipped: 0, total: 0,
  };

  receive(event: Progress): void {
    const view = this.snapshot;
    if (event.type === 'device') {
      view.deviceId = event.value;
    } else if (event.type === 'operation') {
      const { taskId, attemptId, operationId, testName, action, target, startedAt, endedAt, status } = event.value;
      this.upsert({ id: `${taskId}:${attemptId}:${operationId}`, testId: taskId, title: testName,
        attemptId, action, target, startedAt, endedAt, status });
    } else if (event.type === 'test') {
      const { taskId, titlePath, attemptId, status } = event.value;
      if (!taskId || taskId.length > 256) return;
      // Attempt outcomes can change on retry or expected failure. Count only runner-final cases.
      const previous = this.cases.get(taskId);
      if (previous === undefined) this.cases.set(taskId, 'queued');
      view.total = this.cases.size;
      if (!attemptId && status !== 'queued') {
        if (previous === 'passed' || previous === 'failed' || previous === 'skipped') view[previous]--;
        if (status !== 'running') view[status]++;
        this.cases.set(taskId, status);
      }
      if (status !== 'queued') {
        const title = titlePath.join(' › ').slice(0, 160);
        const last = [...view.steps].reverse().find(step => step.testId === taskId && !step.action);
        const attempt = attemptId ?? last?.attemptId ?? 'attempt-0';
        this.upsert({ id: `${taskId}:${attempt}`, testId: taskId, title, attemptId: attempt, status });
      }
    } else return;
    view.revision++;
  }

  private upsert(step: Step) {
    const view = this.snapshot;
    const index = view.steps.findIndex(item => item.id === step.id);
    if (index >= 0) view.steps[index] = step;
    else {
      view.steps.push(step);
      if (view.steps.length > 128) {
        // A long case keeps its header until its final visible operation ages out.
        const [first, next] = view.steps;
        const keepHeader = !first.action && next.action && first.testId === next.testId && first.attemptId === next.attemptId;
        view.steps.splice(keepHeader ? 1 : 0, 1);
        view.truncated = true;
      }
    }
  }
}
