import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { FrameDecoder, hello, maxFrameBytes, parseInput, request, schemaV1 } from '../src/index.js';

it('accepts the server handshake used by the Studio macOS contract test', () => {
  const fixture = readFileSync(new URL('../../../studio/contracts/ipc-v1.jsonl', import.meta.url), 'utf8');
  const [call, response, event] = fixture.trimEnd().split('\n').map(line => JSON.parse(line));
  request.parse(call);
  expect(call.method).toBe('server.hello');
  const input = parseInput('server.hello', call.params);
  const welcome = hello.parse(response.result);
  expect(response.id).toBe(call.id);
  expect(input.protocolVersions).toContain(welcome.protocolVersion);
  expect(event).toMatchObject({ method: 'task.event', params: { subscriptionId: 'sub-01', taskId: 'explore-01', seq: 7 } });
});

it('allows only a refresh flag for the simulator inventory before opening a project', () => {
  expect(parseInput('simulators.list', {})).toEqual({});
  expect(parseInput('simulators.list', { refresh: true })).toEqual({ refresh: true });
  expect(() => parseInput('simulators.list', { refresh: 'yes' })).toThrow('INVALID_INPUT');
  expect(() => parseInput('simulators.list', { projectHandle: 'project' })).toThrow('INVALID_INPUT');
  expect(() => parseInput('devices.list', {})).toThrow('INVALID_INPUT');
});

it('decodes split UTF-8 and consecutive messages, never an incomplete final request', () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/v1.json', import.meta.url), 'utf8'));
  const stream = Buffer.from(fixture.map((value: unknown) => JSON.stringify(value)).join('\n'));
  const decoder = new FrameDecoder();
  const frames: any[] = [];
  const consume = (line: string) => frames.push(JSON.parse(line));
  const split = stream.indexOf('示') + 1;
  decoder.push(stream.subarray(0, split), consume);
  decoder.push(stream.subarray(split), consume);
  expect(frames).toEqual(fixture.slice(0, -1));
  hello.parse(frames[1].result);
  for (const message of frames.filter(item => item.method)) {
    request.parse(message);
    parseInput(message.method, message.params);
  }
  expect(schemaV1().oneOf.length).toBeGreaterThan(10);
});
it('counts bytes without LF and rejects unnegotiated input fields', () => {
  const decoder = new FrameDecoder();
  decoder.push(Buffer.alloc(maxFrameBytes, 65), () => {});
  decoder.push(Buffer.from('\n'), line => expect(line.length).toBe(maxFrameBytes));
  expect(() => decoder.push(Buffer.alloc(maxFrameBytes + 1), () => {})).toThrow('FRAME_TOO_LARGE');
  expect(() => parseInput('project.open', { path: '/tmp', mode: 'blackbox', requestedPermissions: [], trusted: true })).toThrow('INVALID_INPUT');
});

it('requires explicit consent and unique reviewed targets for simulator deletion', () => {
  const target = { id: 'avd:demo', token: 'a'.repeat(64) };
  const input = { operationId: 'op', confirmed: true, targets: [target] };
  expect(parseInput('simulators.delete', input)).toEqual(input);
  for (const override of [{ confirmed: false }, { targets: [] }, { targets: [target, target] },
    { targets: [{ id: 'all' }] }, { path: '/tmp' }, { targets: [{ ...target, force: true }] }]) {
    expect(() => parseInput('simulators.delete', { ...input, ...override })).toThrow('INVALID_INPUT');
  }
});

it('boots one simulator without accepting tool arguments or device aliases', () => {
  const input = { operationId: 'boot', id: 'avd:Pixel_10' };
  expect(parseInput('simulators.boot', input)).toEqual(input);
  for (const override of [{ id: 'all' }, { id: 'booted' }, { id: 'avd:../demo' }, { args: ['-wipe-data'] }, { operationId: '' }]) {
    expect(() => parseInput('simulators.boot', { ...input, ...override })).toThrow('INVALID_INPUT');
  }
});

it('allows only running simulator identifiers for shutdown', () => {
  const input = { operationId: 'stop', id: 'emulator-5554', avdName: 'QA' };
  expect(parseInput('simulators.shutdown', input)).toEqual(input);
  for (const id of ['avd:Pixel', 'usb', 'all', 'booted', '-s']) {
    expect(() => parseInput('simulators.shutdown', { ...input, id })).toThrow('INVALID_INPUT');
  }
});

it('limits observation projections to reads and source labels to known clients', () => {
  const ref = { projectHandle: 'p', taskId: 't', runId: 'r', view: 'observation' };
  expect(parseInput('task.list', { projectHandle: 'p', view: 'observation' }).view).toBe('observation');
  for (const method of ['task.subscribe', 'task.snapshot'] as const) expect(parseInput(method, ref)).toEqual(ref);
  const start = { projectHandle: 'p', kind: 'run', requestKey: 'k', source: 'Codex', input: {} };
  expect(parseInput('task.start', start)).toEqual(start);
  expect(() => parseInput('task.start', { ...start, source: 'untrusted free text' })).toThrow('INVALID_INPUT');
  expect(() => parseInput('task.cancel', { ...ref, operationId: 'cancel', expectedEpoch: 1 })).toThrow('INVALID_INPUT');
});

it('requests a project home reset without a client-provided route or hook', () => {
  const input = { projectHandle: 'project', sessionId: 'session', operationId: 'reset' };
  expect(parseInput('app.resetHome', input)).toEqual(input);
  expect(() => parseInput('app.resetHome', { ...input, homeRoute: '/' })).toThrow('INVALID_INPUT');
  expect(() => parseInput('app.resetHome', { ...input, goHome: './other.ts' })).toThrow('INVALID_INPUT');
});

it('limits launch to one specific device and permits control only by a managed run ID', () => {
  const launch = { projectHandle: 'project', operationId: 'start', deviceId: 'emulator-5554', configuration: 'Dev' };
  expect(parseInput('app.launch', launch)).toEqual(launch);
  for (const extra of [{ deviceId: 'all' }, { deviceId: '-d' }, { env: {} }, { flutterArgs: ['--release'] }]) {
    expect(() => parseInput('app.launch', { ...launch, ...extra })).toThrow('INVALID_INPUT');
  }
  expect(() => parseInput('app.stop', launch)).toThrow('INVALID_INPUT');
});

it('allows a catalog with no files to load the configured virtual users', () => {
  const input = { projectHandle: 'project', patterns: [] };
  expect(parseInput('tests.catalog', input)).toEqual(input);
});
