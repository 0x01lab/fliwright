import type { TestCaseResult } from '../types.js';
import { activeRun, connectServer, openProject, watchActivity, type LocalClient, type ProjectActivity } from '@fliwright/client';

/** Follow the server already serving the workspace. Never start or upgrade one on a timer. */
export function followActivity(entry: () => string, workspace: () => string | undefined,
  changed: (value: ProjectActivity) => void,
  finished: (runId: string, created: number, results: TestCaseResult[]) => void,
  report: (error: unknown) => void) {
  let disposed = false;
  const stop = new AbortController();
  let client: LocalClient | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let reported: string | undefined;
  let lastError: string | undefined;
  const poll = async () => {
    try {
      const cwd = workspace();
      if (!cwd) return;
      const server = await connectServer(entry(), undefined, false);
      if (!server) return;
      client = server.client;
      if (disposed || workspace() !== cwd) return;
      const renew = Date.now() + 55 * 60_000;
      const projectHandle = await openProject(client, cwd, 'blackbox', ['observe', 'execute'], 'Follow shared app and test runs');
      for await (const view of watchActivity(client, [projectHandle], stop.signal)) {
        if (disposed || workspace() !== cwd || Date.now() > renew) break;
        changed(view);
        const latest = view.runs[0];
        if (latest && !activeRun(latest) && latest.taskId !== reported) {
          const { taskId, runId, created } = latest;
          const { result } = await client.call<{result?: {artifacts?: {runId?: string}; results?: TestCaseResult[]}}>(
            'task.snapshot', { projectHandle, taskId, runId });
          reported = taskId;
          if (!disposed && workspace() === cwd && result?.artifacts?.runId && Array.isArray(result.results)) {
            finished(result.artifacts.runId, created, result.results);
          }
        }
        lastError = undefined;
      }
    } catch (error) {
      if (!disposed && lastError !== String(error)) report(error);
      lastError = String(error);
    } finally {
      client?.close();
      client = undefined;
      if (!disposed) timer = setTimeout(poll, 2500);
    }
  };
  void poll();
  return { dispose() { disposed = true; stop.abort(); clearTimeout(timer); client?.close(); } };
}
