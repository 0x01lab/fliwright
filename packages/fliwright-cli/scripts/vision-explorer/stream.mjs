import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// Measure display changes during normal Bridge dispatch and verification.
// Only the frame bound to the Flutter control catalog goes to the model.
export async function withFrameStream(udid, scratch, signal, run) {
  const script = fileURLToPath(new URL('../scripts/simulator-frames/run.sh', import.meta.resolve('@fliwright/native')));
  const child = spawn('bash', [script, udid, '300', '30'], {
    detached: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, TMPDIR: scratch, FLIWRIGHT_FRAME_EVENTS_ONLY: '1' },
  });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  let ready = false;
  let lastMotion = performance.now();
  let measurement;
  let failure;
  const reader = (async () => {
    for await (const line of lines) {
      const event = JSON.parse(line);
      if (event.event === 'ready') {
        if (event.udid !== udid) throw new Error('Wrong simulator stream.');
        ready = true;
      }
      if (event.event === 'change') lastMotion = performance.now();
      if (!measurement) continue;
      if (event.event === 'change') {
        measurement.firstChangeMs ??= Math.round(performance.now() - measurement.start);
        measurement.frame = undefined;
      }
      if (event.event === 'stable' && measurement.firstChangeMs !== undefined) {
        measurement.frame = { seq: event.seq, rect: event.rect, quietMs: event.quietMs };
      }
    }
    throw new Error('Simulator stream ended.');
  })().catch(error => { failure = error; });

  const stream = {
    // A local tab decision may arrive while the previous transition is still
    // animating. Let it settle before the Robot checks the live layout again.
    async waitForQuiet() {
      const deadline = performance.now() + 1600;
      while (performance.now() - lastMotion < 150 && performance.now() < deadline) {
        signal.throwIfAborted();
        if (failure) throw failure;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    },
    begin() {
      if (failure) throw failure;
      measurement = { start: performance.now() };
    },
    finish() {
      const { start, firstChangeMs, frame } = measurement;
      measurement = undefined;
      return { firstChangeMs, frame, feedbackMs: Math.round(performance.now() - start) };
    },
  };
  try {
    const deadline = performance.now() + 15000;
    while (!ready) {
      signal.throwIfAborted();
      if (failure) throw failure;
      if (performance.now() >= deadline) throw new Error('Simulator stream startup timed out.');
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    return await run(stream);
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGTERM'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    await Promise.all([reader, closed]);
  }
}
