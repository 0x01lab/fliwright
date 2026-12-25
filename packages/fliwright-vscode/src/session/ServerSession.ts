import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { appSessions, connectServer, openProject, type LocalClient } from '@fliwright/client';
import type { FormHelperOptions, FormAnalyzeResult, FormFillResult, WebSocketMockCall, WebSocketMockRule, WebSocketMockPushResult } from '@fliwright/core';

type Listener = (oldValue: unknown, newValue: unknown) => void;
/** The extension only owns its project handle and subscriptions. */
export class ServerSession {
  private client?: LocalClient;
  private projectHandle?: string;
  sessionId?: string;
  private watches = new Map<string, {listeners:Set<Listener>; ready:Promise<void>; stop:()=>void}>();
  constructor(private cwd: string, private entry: string) {}
  identity: import('../types.js').DeviceIdentity = {};
  async connect(vmUrl?: string, deviceId?: string, sessionId?: string, automatic = false) {
    const { client } = (await connectServer(this.entry, undefined, true, 'session.acquire'))!;
    this.client = client;
    const projectHandle = this.projectHandle = await openProject(client, this.cwd, 'blackbox', ['observe','execute','control'], 'Connect editor');
    if (!sessionId && (!vmUrl || automatic)) {
      const live = await appSessions(client, projectHandle);
      if (live.length === 1) sessionId = live[0].sessionId;
      if (live.length > 1) {
        if (automatic) throw new Error('SESSION_AMBIGUOUS');
        const vscode = await import('vscode');
        const picked = await vscode.window.showQuickPick(live.map(item => ({
          label: item.deviceName ?? 'Flutter device', description: [item.appName, item.platform].filter(Boolean).join(' · '),
          detail: item.sessionId, sessionId: item.sessionId,
        })), { title: 'Choose a Flutter session' });
        if (!picked) throw new Error('SESSION_UNAVAILABLE');
        sessionId = picked.sessionId;
      }
    }
    const target = sessionId ? {sessionId} : vmUrl ? {vmUrl, deviceId} : undefined;
    const session = await client.call<import('../types.js').DeviceIdentity & {sessionId: string}>('session.acquire',
      { projectHandle, target, operationId: randomUUID() }, 90000);
    this.sessionId = session.sessionId;
    const { deviceName, appName, platform } = session;
    this.identity = { deviceName, appName, platform, deviceId: session.deviceId };
  }
  private request<T>(method:string, params:object={},write=false) {
    if (!this.client || !this.sessionId) throw new Error('No active Fliwright session.');
    return this.client.call<T>(method,{...params,projectHandle:this.projectHandle,sessionId:this.sessionId,...(write && {operationId:randomUUID()})},90000);
  }
  async dispose() {
    for (const watch of this.watches.values()) watch.stop();
    try { if(this.sessionId) await this.request('session.detach'); }
    finally {this.client?.close(); this.client=undefined; this.sessionId=undefined;}
  }
  handshake() { return this.request('app.handshake'); }
  async health() {
    const status = await this.request<{connected:boolean}>('session.status');
    if (!status.connected) throw new Error('Flutter app disconnected.');
  }
  mockDebug() { return this.request('mock.debug'); }
  async mockRoutes() { return {routes:await this.request('mock.active')}; }
  readonly mock = {
    listFlutterRoutes:()=>this.request<Array<{id?:string;method?:string;path:string}>>('mock.active'),
    routeFlutter:(endpoint:string,response:object)=>this.request('mock.route',{endpoint,response},true),
    removeFlutterRoute:(endpoint:string,method='GET')=>this.request<void>('mock.removeRoute',{endpoint,method},true),
    clearFlutterRoutes:()=>this.request<void>('mock.clearRoutes',{},true),
  };
  readonly websocketMock = {
    isSupported:()=>this.request<boolean>('ws.supported'),
    getRules:async()=> (await this.request<{rules:WebSocketMockRule[]}>('ws.rules')).rules,
    setRules:(rules:unknown[])=>this.request('ws.setRules',{rules},true),
    push:(push:object)=>this.request<WebSocketMockPushResult>('ws.send',{push},true),
    clearRules:()=>this.request('ws.clear',{},true),
    getCalls:async()=>{
      const all:WebSocketMockCall[]=[];
      let cursor:string|undefined;
      do {
        const page:{items:WebSocketMockCall[];nextCursor?:string}=await this.request('ws.calls',{limit:200,cursor});
        all.push(...page.items); cursor=page.nextCursor;
      } while(cursor);
      return all;
    },
    clearCalls:()=>this.request('ws.clearCalls',{},true),
  };
  private async form<T>(method:string,options:FormHelperOptions={},fields?:string[]) {
    const file = options.rulesFile;
    const ref = file ? {path:relative(this.cwd,file),revision:createHash('sha256').update(await readFile(file)).digest('hex')} : {};
    return this.request<T>(method,{...ref,dataIndex:options.dataIndex,fields},method==='form.fill');
  }
  readonly page = {
    formHelper:{
      analyze:(options?:FormHelperOptions)=>this.form<FormAnalyzeResult>('form.analyze',options),
      fill:(options?:FormHelperOptions)=>this.form<FormFillResult>('form.fill',options),
      fillFields:(fields:string[],options?:FormHelperOptions)=>this.form<FormFillResult>('form.fill',options,fields),
    },
  };
  readonly state = {
    listProviders:()=>this.request('state.list'),
    status:()=>this.request('state.status'),
    read:async(key:string)=>(await this.request<{value:unknown}>('state.read',{key})).value,
    overrideWithResult:(key:string,value:unknown)=>this.request('state.override',{key,value},true),
    watch:async(key:string,callback:Listener)=>{
      let watch = this.watches.get(key);
      if (!watch) {
        const listeners = new Set<Listener>();
        let timer:ReturnType<typeof setTimeout> | undefined;
        const stop = () => {
          if (this.watches.get(key)?.listeners !== listeners) return;
          this.watches.delete(key);
          clearTimeout(timer);
          listeners.clear();
          void this.request('state.unwatch',{key},true).catch(()=>{});
        };
        const ready = this.request<{seq:number}>('state.watch',{key},true).then(({seq})=>{
          const poll = async () => {
            try {
              const {changes} = await this.request<{changes:{seq:number;oldValue:unknown;newValue:unknown}[]}>('state.changes',{key,afterSeq:seq});
              for(const change of changes) {
                seq=change.seq;
                for(const listener of listeners) listener(change.oldValue,change.newValue);
              }
            } catch {stop();}
            if (listeners.size) timer=setTimeout(poll,300);
          };
          if (listeners.size) timer=setTimeout(poll,300);
        }).catch(error=>{stop();throw error;});
        watch = {listeners,ready,stop};
        this.watches.set(key,watch);
      }
      const listener:Listener = (oldValue,newValue)=>callback(oldValue,newValue);
      watch.listeners.add(listener);
      await watch.ready;
      return () => {
        if (watch.listeners.delete(listener) && !watch.listeners.size) watch.stop();
      };
    },
  };
}
