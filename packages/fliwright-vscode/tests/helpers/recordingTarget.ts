import { vi } from 'vitest';
import { SharedRecording } from '@fliwright/cli/run';
export function recordingTarget(recorder: any, verify = vi.fn()) {
  const task = { taskId: 'recording-12345', rawEventCount: recorder.getRawEventCount(), operationCount: recorder.getOperations?.().length ?? 0 };
  let recording: any;
  const shared = {
    task, close: vi.fn(), verify,
    watch: async (notify: Function) => { await recorder.start({ onOperation: () => notify(task) }); notify(task); },
    stop: async () => { recording = await recorder.stop(); },
    capture: async () => ({ recording, artifactDirectory: recorder.getArtifactDirectory?.(), selectors: recorder.getSelectors?.() ?? new Map() }),
    update: async ({ frame }: any) => {
      if (frame) {
        recorder.setOperationIncluded(recording.frames.find((f: any) => f.id === frame.frameId).operationIndex, frame.included);
        recording = { ...recording, frames: recorder.getFrames(), operations: recorder.getOperations() };
      }
    },
  };
  vi.spyOn(SharedRecording, 'open').mockResolvedValueOnce(shared as any);
  return { cwd: '/project', entry: 'fixture', vmUrl: 'ws://fixture' };
}
