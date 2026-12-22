import { realpath, readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { mockRuleController, normalizeMockEndpointConfig, type FliwrightDriver } from '@fliwright/core';
import { CliError } from '../CommandRegistry.js';
import { fillFormFieldsCapability, analyzeFormCapability, fillFormCapability } from '../capabilities/form.js';
import { runGoHome } from './GoHome.js';
import { digest } from './RecordingStore.js';

interface Options { fields?: string[]; key?:string; value?:unknown; afterSeq?:number; handle?:string; endpoint?:string; response?:Parameters<FliwrightDriver['mock']['routeFlutter']>[1]; method?:string; rules?:Parameters<FliwrightDriver['websocketMock']['setRules']>[0]; push?:Parameters<FliwrightDriver['websocketMock']['push']>[0]; path?: string; revision?: string; index?: number; dataIndex?: number; ruleName?: string }
function fail(code: string): never { throw new CliError(code, code, code === 'INVALID_INPUT' ? 2 : 4); }
interface Watch { listeners:Set<string>; stop:()=>void; seq:number; changes:Array<{seq:number;oldValue:unknown;newValue:unknown}> }
const watches = new WeakMap<FliwrightDriver,Map<string,Watch>>();
export async function performProfile(driver: FliwrightDriver, cwd: string, command: string, input: Options, signal: AbortSignal) {
  if (command === 'app.handshake') return driver.sendRequest('ext.fliwright.handshake',{protocolVersion:'2'});
  if (command === 'app.resetHome') return runGoHome(driver, cwd, signal);
  if (command === 'mock.active') return driver.mock.listFlutterRoutes();
  if (command === 'mock.debug') return driver.sendRequest('ext.fliwright.mock.debugState',{});
  if (command === 'mock.route') return driver.mock.routeFlutter(input.endpoint!,input.response!);
  if (command === 'mock.removeRoute') { await driver.mock.removeFlutterRoute(input.endpoint!,input.method!); return {removed:true}; }
  if (command === 'mock.clearRoutes') { await driver.mock.clearFlutterRoutes(); return {cleared:true}; }
  if (command.startsWith('state.')) {
    const state = driver.state as typeof driver.state & {
      status?: () => Promise<unknown>;
      overrideWithResult?: (key:string,value:unknown) => Promise<unknown>;
    };
    const key = input.key!;
    if (command === 'state.list') return state.listProviders();
    if (command === 'state.status') { if (!state.status) fail('CAPABILITY_UNAVAILABLE'); return state.status(); }
    if (command === 'state.read') return {value:await state.read(key)};
    if (command === 'state.override') { if (!state.overrideWithResult) fail('CAPABILITY_UNAVAILABLE'); return state.overrideWithResult(key,input.value); }
    const watched = watches.get(driver) ?? new Map<string,Watch>();
    watches.set(driver,watched);
    let current = watched.get(key);
    if (command === 'state.watch') {
      if (!current) {
        const item:Watch = { listeners:new Set(),seq:0,changes:[],stop:()=>{} };
        item.stop = await state.watch(key,(oldValue,newValue)=>{
          item.changes.push({seq:++item.seq,oldValue,newValue});
          if(item.changes.length>100)item.changes.shift();
        });
        watched.set(key,item); current=item;
      }
      current.listeners.add(input.handle!);
      return {seq:current.seq};
    }
    if(command === 'state.unwatch') {
      if(current?.listeners.delete(input.handle!) && !current.listeners.size){ current.stop(); watched.delete(key); }
      return {removed:true};
    }
    if(!current?.listeners.has(input.handle!)) fail('ACTION_UNAVAILABLE');
    return {changes:current.changes.filter(change=>change.seq>input.afterSeq!)};
  }
  const folder = command.startsWith('ws.') ? 'mocks/websocket' : command.startsWith('form.') ? 'forms' : 'mocks/api';
  const file = input.path && resolve(cwd, input.path);
  let source = '';
  if (file) {
    if (!file.startsWith(resolve(cwd, '.fliwright', folder) + sep) || !file.endsWith('.json') || await realpath(file).catch(() => '') !== file) fail('INVALID_INPUT');
    source = await readFile(file, 'utf8');
    if (digest(source) !== input.revision) fail('REVISION_CONFLICT');
  }
  if (command.startsWith('form.')) {
    const options = { rulesFile: file || undefined, requireRuleMatch: Boolean(file), dataIndex: input.dataIndex };
    if (input.fields) return fillFormFieldsCapability(driver,input.fields,options);
    return command === 'form.fill' ? fillFormCapability(driver, options) : analyzeFormCapability(driver, options);
  }
  if (command.startsWith('ws.')) {
    const ws = driver.websocketMock;
    if (command === 'ws.supported') return ws.isSupported();
    if (command === 'ws.send') return ws.push(input.push!);
    if (command === 'ws.setRules') {await ws.setRules(input.rules!);return {applied:true};}
    if (!await ws.isSupported()) fail('CAPABILITY_UNAVAILABLE');
    if (command === 'ws.rules') return { rules: await ws.getRules() };
    if (command === 'ws.calls') return { items: await ws.getCalls() };
    if (command === 'ws.clearCalls') { await ws.clearCalls(); return { cleared: true }; }
    if (command === 'ws.clear') await ws.clearRules();
    else {
      const profile = JSON.parse(source);
      if (command === 'ws.push') {
        const push = profile.pushes?.[input.index!];
        if (!push) fail('INVALID_INPUT');
        return ws.push(push);
      }
      if (!Array.isArray(profile.rules)) fail('INVALID_INPUT');
      await ws.setRules(profile.rules);
    }
    return { applied: true, rules: await ws.getRules() };
  }
  const { endpoint, method, rules } = normalizeMockEndpointConfig(JSON.parse(source));
  const rule = rules.find(item => item.name === input.ruleName);
  const active = async () => (await mockRuleController.listFlutterRoutes(driver.mock))
    .find(route => route.path === endpoint && route.method?.toUpperCase() === method.toUpperCase());
  if (command === 'mock.remove') {
    if (!rule || mockRuleController.parseRouteId((await active())?.id)?.ruleName !== rule.name) fail('RULE_NOT_ACTIVE');
    await mockRuleController.removeFlutterRule(driver.mock, endpoint, method);
  } else if (command === 'mock.applyProfile') {
    if (!rule) fail('INVALID_INPUT');
    await mockRuleController.applyFlutterRule(driver.mock, endpoint, method, rule);
  }
  const current = await active();
  return { activeRoutes: current ? [current] : [], ruleName: mockRuleController.parseRouteId(current?.id)?.ruleName };
}
