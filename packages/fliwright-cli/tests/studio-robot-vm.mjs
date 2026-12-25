// Deterministic VM Service for the native Studio ↔ CLI integration tests.
// The second observation on the detail page waits for cancellation, so both
// clients can inspect the first completed attempt without racing the next one.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { WebSocketServer } from 'ws';
import { discoverInteractions, EndpointLeaseManager } from '@fliwright/core';

if (process.argv[2]) {
  try {
    const lease = await new EndpointLeaseManager().acquire(process.argv[2], { signal: AbortSignal.timeout(300) });
    await lease.release();
    console.log('free');
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    console.log('owned');
  }
} else {
  let page = 'home';
  let rules = [];
  let member = false;
  let frame = 0;
  let detailFrames = 0;
  function observation(surface) {
    const keys = surface === 'home' ? ['menu-detail', 'help', 'settings'] : ['back'];
    if (surface === 'home' && existsSync('extra')) keys.push('new-page');
    const buildId = existsSync('build-id') ? readFileSync('build-id', 'utf8') : undefined;
    return { protocolVersion: 1, buildId, frameId: String(++frame), views: [{ viewId: '0',
      viewport: { x: 0, y: 0, width: 320, height: 640 },
      environment: { pixelRatio: 2, textScale: 1, locale: 'en', brightness: 'light', keyboardInset: 0 },
      targets: keys.map((key, i) => {
        const bounds = { x: 10, y: i * 50, width: 40, height: 40 };
        return { key, identity: [key], surface, identityKind: 'key', widgetType: 'TextButton', bounds, visibleRegion: bounds,
          hitPoint: { x: 30, y: bounds.y + 20 }, actions: [{ kind: 'tap', availability: 'available', evidence: 'widget-binding' }] };
      }) }] };
  }
  const actions = [];
  for (const name of ['home', 'detail']) {
    const { views } = await discoverInteractions(async () => observation(name));
    actions.push(views[0].targets[0].actions[0].id);
  }
  const vm = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  vm.once('listening', () => console.log(JSON.stringify({ url: `ws://127.0.0.1:${vm.address().port}/ws`, actions })));
  vm.on('connection', socket => socket.on('message', raw => {
    const { id, method, params } = JSON.parse(String(raw));
    let result = { success: true };
    if (method === 'getVM') result = { isolates: [{ id: 'isolates/1' }] };
    if (method === 'ext.fliwright.handshake') result = { status: 'ok', compatible: true, initialized: true, protocolVersion: 2, dartSdkVersion: '3.test',
      bridgeCapabilities: { modules: [{ id: 'websocketMock' }], recordingProtocolVersion: 2, recordingBeforeDispatchTarget: true, recordingFocusedInputController: true } };
    if (method === 'ext.fliwright.startRecording' || method === 'ext.fliwright.stopRecording') {
      const recording = method.endsWith('startRecording');
      appendFileSync('captures', recording ? 'start\n' : 'stop\n');
      result = { sessionId: params.sessionId, protocolVersion: 2, recording, ...(!recording && { lastSequence: existsSync('gap') ? 1 : 0 }) };
    }
    if (method === 'ext.fliwright.websocket.setRules') rules = JSON.parse(params.rules);
    if (method === 'ext.fliwright.websocket.getRules') result = { success: true, rules };
    if (method === 'ext.fliwright.screenshot') result = { success: true, width: 1, height: 1, screenshot: 'iVBORw0KGgo=' };
    if (method === 'ext.fliwright.resetRouteStack') {
      page = 'home';
      detailFrames = 0;
    }
    if (method === 'ext.fliwright.app.invoke') {
      if (params.method === 'seedLoggedIn') member = true;
      if (params.method === 'clearSession') member = false;
      result = { success: true, result: { isAuthenticated: member } };
    }
    if (method === 'ext.fliwright.discover') {
      if (page === 'detail' && ++detailFrames > 1) {
        writeFileSync('waiting', 'true');
        return;
      }
      result = observation(page);
    }
    if (method === 'ext.fliwright.click') {
      appendFileSync('clicks', page + '\n');
      page = existsSync('branches') ? (member ? '/details' : '/verify') : 'detail';
    }
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }));
}
