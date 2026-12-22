import { describe, expect, it } from 'vitest';
import { parseDaemonLines } from '../../src/daemon/SubprocessDaemonTransport.js';

describe('parseDaemonLines', () => {
  it('parses an array-wrapped event line into messages', () => {
    const line = JSON.stringify([{ event: 'daemon.connected', params: { version: '3.x' } }]);

    expect(parseDaemonLines(line)).toEqual([{ event: 'daemon.connected', params: { version: '3.x' } }]);
  });

  it('ignores non-JSON lines', () => {
    expect(parseDaemonLines('not json')).toEqual([]);
  });
});

it('ignores JSON noise and malformed event payloads without losing a valid machine event', () => {
  expect(parseDaemonLines('null')).toEqual([]);
  expect(parseDaemonLines('[null,42,{"event":"app.progress","params":null},{"event":"app.started","params":{"appId":"a"}}]'))
    .toEqual([{ event: 'app.started', params: { appId: 'a' } }]);
});
