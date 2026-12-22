import { describe, expect, it, vi } from 'vitest';
import type { ServerSession } from '../src/session/ServerSession.js';
import { FliwrightSession } from '../src/session/FliwrightSession.js';

function createDriverStub(overrides: Partial<ServerSession> = {}): ServerSession {
  return {
    connect: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
    handshake: vi.fn(async () => ({status:'ok',compatible:true,initialized:true})),
    health: vi.fn(async () => ({})),
    ...overrides,
  } as unknown as ServerSession;
}

describe('FliwrightSession', () => {
  it('reports driver construction failures as connection errors', async () => {
    const session = new FliwrightSession({ createDriver: () => { throw new Error('Driver initialization failed'); } });
    try {
      await expect(session.connect('ws://127.0.0.1:8181/ws')).resolves.toMatchObject({
        status: 'error', message: 'Driver initialization failed',
      });
      expect(session.state.status).toBe('error');
    } finally {
      session.dispose();
    }
  });

  it('rejects a reachable VM without a bridge instead of enabling screenshot commands', async () => {
    const driver = createDriverStub({
      handshake: vi.fn(async () => {
        throw new Error('VM Service error [-32601]: Unknown method "ext.fliwright.handshake".');
      }),
    });
    const session = new FliwrightSession({ createDriver: () => driver });

    const state = await session.connect('ws://127.0.0.1:8181/ws');

    expect(state).toMatchObject({ status: 'error', message: expect.stringMatching(/Fliwright bridge.*not registered/i) });
    expect(state.status === 'error' && state.message).toMatch(/FliwrightBridge\.init/);
    expect(state.status === 'error' && state.message).toMatch(/entrypoint/i);
    expect(driver.dispose).toHaveBeenCalled();
    expect(() => session.connectedSession).toThrow(/Connect/);
    session.dispose();
  });

  it.each([
    { status: 'ok', compatible: false, initialized: true },
    { status: 'ok', compatible: true, initialized: false },
    { status: 'ok' },
    null,
  ])('rejects an unready or incompatible bridge handshake %j', async (handshake) => {
    const driver = createDriverStub({ handshake: vi.fn(async () => handshake) });
    const session = new FliwrightSession({ createDriver: () => driver });

    await expect(session.connect('ws://127.0.0.1:8181/ws')).resolves.toMatchObject({ status: 'error' });
    expect(driver.dispose).toHaveBeenCalled();
    expect(() => session.connectedSession).toThrow();
    session.dispose();
  });

  it('verifies an active VM Service connection with getVM', async () => {
    const driver = createDriverStub();
    const session = new FliwrightSession({ createDriver: () => driver });

    await session.connect('ws://127.0.0.1:8181/ws');

    expect(driver.handshake).toHaveBeenCalledOnce();
    await expect(session.verifyConnection()).resolves.toBe(true);
    expect(driver.health).toHaveBeenCalledOnce();
  });

  it('marks a lost connection as an error and disposes the stale driver', async () => {
    const driver = createDriverStub({
      health: vi.fn(async () => {
        throw new Error('WebSocket connection closed');
      }),
    });
    const session = new FliwrightSession({ createDriver: () => driver });

    await session.connect('ws://127.0.0.1:8181/ws');

    await expect(session.verifyConnection()).resolves.toBe(false);
    await session.markConnectionLost('VM Service connection lost.');

    expect(driver.dispose).toHaveBeenCalled();
    expect(session.state).toEqual({
      status: 'error',

      message: 'VM Service connection lost.',
    });
  });

  it('keeps the connected driver available while recording', async () => {
    const driver = createDriverStub();
    const session = new FliwrightSession({ createDriver: () => driver });

    await session.connect('ws://127.0.0.1:8181/ws');
    session.setRecording();

    expect(session.connectedSession).toBe(driver);
  });

  it('checks a paused app on retry and reuses it after Continue without replaying reset', async () => {
    const paused = Object.assign(new Error('APP_DEBUGGER_PAUSED'), { code: 'APP_DEBUGGER_PAUSED' });
    const driver = createDriverStub({ sessionId: 'run' });
    const session = new FliwrightSession({ createDriver: () => driver });
    try {
      await session.connect();
      session.notePausedApp('run');
      vi.mocked(driver.handshake).mockRejectedValueOnce(paused);
      await expect(session.ensureTestAppReady()).rejects.toThrow(/Continue/);
      await session.ensureTestAppReady();
      await session.ensureTestAppReady();
      expect(driver.handshake).toHaveBeenCalledTimes(3);
      expect(driver.dispose).not.toHaveBeenCalled();
      expect(session.connectedSession).toBe(driver);
    } finally { await session.disconnect(); session.dispose(); }
  });

  it('leaves a replacement app alone when the editor reconnects during a test', async () => {
    const driver = createDriverStub({ sessionId: 'replacement' });
    const session = new FliwrightSession({ createDriver: () => driver });
    try {
      await session.connect();
      session.notePausedApp('original');
      await session.ensureTestAppReady();
      expect(driver.handshake).toHaveBeenCalledOnce();
    } finally { await session.disconnect(); session.dispose(); }
  });
});

it('preserves the shared session identifier through running and idle states', async () => {
  const session = new FliwrightSession({createDriver: () => createDriverStub({sessionId:'shared'})});
  await session.connect(undefined, undefined, 'shared');
  const previous = session.setRunning('case');
  expect(session.state).toMatchObject({sessionId:'shared'});
  session.finishRunning(previous);
  expect(session.state).toMatchObject({status:'connected',sessionId:'shared'});
  session.dispose();
});
