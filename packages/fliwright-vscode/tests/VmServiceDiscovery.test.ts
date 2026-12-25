import { __setWorkspaceRoot } from 'vscode';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractVmServiceUrls,
  normalizeVmServiceUrl,
  VmServiceDebugOutput,
} from '../src/session/VmServiceDiscovery.js';


describe('VmServiceDiscovery', () => {
  beforeEach(() => __setWorkspaceRoot('/project'));
  afterEach(() => {
    __setWorkspaceRoot(undefined);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('normalizes http VM Service URLs to websocket URLs', () => {
    expect(normalizeVmServiceUrl('http://127.0.0.1:8181')).toBe('ws://127.0.0.1:8181/ws');
    expect(normalizeVmServiceUrl('http://127.0.0.1:51830/u37pq71Re0k=/')).toBe('ws://127.0.0.1:51830/u37pq71Re0k=/ws');
    expect(normalizeVmServiceUrl('ws://127.0.0.1:8181/ws')).toBe('ws://127.0.0.1:8181/ws');
  });

  it('extracts VM Service URLs from Flutter and DevTools output', () => {
    const output = [
      'The Dart VM Service is listening on http://127.0.0.1:51830/u37pq71Re0k=/',
      'Debug service listening on ws://127.0.0.1:51999/abc=/ws.',
      'DevTools: http://127.0.0.1:9100/?uri=http%3A%2F%2F127.0.0.1%3A52000%2FdevToken%3D%2F',
    ].join('\n');

    expect(extractVmServiceUrls(output)).toEqual([
      'ws://127.0.0.1:51830/u37pq71Re0k=/ws',
      'ws://127.0.0.1:51999/abc=/ws',
      'ws://127.0.0.1:52000/devToken=/ws',
    ]);
  });

  it('ignores non-VM localhost URLs from Flutter debug output', () => {
    const output = [
      '[fliwright.mock.dio] Dio mock controller set to http://127.0.0.1:52450',
      'GET http://127.0.0.1:8080/api/profile',
      'The Dart VM Service is listening on http://127.0.0.1:51830/u37pq71Re0k=/',
    ].join('\n');

    expect(extractVmServiceUrls(output)).toEqual([
      'ws://127.0.0.1:51830/u37pq71Re0k=/ws',
    ]);
  });




  it('only announces a changed endpoint while retaining fragmented debug output', () => {
    const output = new VmServiceDebugOutput();
    expect(output.append('The Dart VM Service is listening on ')).toBeUndefined();
    expect(output.append('http://127.0.0.1:22222/current=/\n')).toBe('ws://127.0.0.1:22222/current=/ws');
    expect(output.append('ordinary application log\n')).toBeUndefined();
    output.clear();
    expect(output.append('ordinary application log\n')).toBeUndefined();
    expect(output.append('The Dart VM Service is listening on http://127.0.0.1:22222/current=/\n'))
      .toBe('ws://127.0.0.1:22222/current=/ws');
  });

  it('acquires the forwarded endpoint from Dart debugger events even without console output', () => {
    const output = new VmServiceDebugOutput();
    expect(output.accept({ type: 'event', event: 'dart.debuggerUris', body: {
      vmServiceUri: 'http://127.0.0.1:11111/device=/',
      clientVmServiceUri: 'http://127.0.0.1:22222/forwarded=/',
    } })).toBe('ws://127.0.0.1:22222/forwarded=/ws');
    expect(output.accept({ type: 'event', event: 'output', body: { output: 'application log\n' } })).toBeUndefined();
    expect(output.accept(null)).toBeUndefined();
    expect(output.accept({ type: 'response', event: 'dart.debuggerUris', body: { vmServiceUri: 'http://127.0.0.1:11111/' } }))
      .toBeUndefined();
  });

  it('binds the device selected by Flutter to its own forwarded endpoint', () => {
    const first = new VmServiceDebugOutput('configured-device');
    const second = new VmServiceDebugOutput('second-device');
    first.accept({ type: 'event', event: 'flutter.appStart', body: { deviceId: 'actual-device' } });
    first.accept({ type: 'event', event: 'dart.debuggerUris', body: { clientVmServiceUri: 'http://127.0.0.1:11111/first=/' } });
    second.append('Dart VM Service: http://127.0.0.1:22222/second=/\n');

    expect(first.deviceIdForUrl('ws://127.0.0.1:11111/first=/ws')).toBe('actual-device');
    expect(first.deviceIdForUrl('ws://127.0.0.1:22222/second=/ws')).toBeUndefined();
    expect(second.deviceIdForUrl('ws://127.0.0.1:22222/second=/ws')).toBe('second-device');
  });

  it('keeps the debugger-provided forwarded endpoint ahead of later device log URLs', async () => {
    const output = new VmServiceDebugOutput();
    output.accept({ type: 'event', event: 'dart.debuggerUris', body: {
      clientVmServiceUri: 'http://127.0.0.1:22222/forwarded=/',
    } });
    expect(output.append('Dart VM Service: http://127.0.0.1:11111/device=/\n')).toBeUndefined();

    output.clear();
    expect(output.append('Dart VM Service: http://127.0.0.1:33333/restarted=/\n'))
      .toBe('ws://127.0.0.1:33333/restarted=/ws');
  });

  it('retains an announced endpoint after verbose logs evict its original line', () => {
    const output = new VmServiceDebugOutput();
    output.append('Dart VM Service: http://127.0.0.1:22222/current=/\n');
    expect(output.append('application log\n'.repeat(2000))).toBeUndefined();
  });
});
