import { randomUUID } from 'node:crypto';
import { connectServer, openProject, type LocalClient } from '@fliwright/client';
import { normalizeSnapshot, type TddLoopStatusSource } from './TddLoopStatusSource.js';

interface Session { sessionId:string; generation:string; hasTdd?:boolean }
interface Page { items: Session[]; nextCursor?:string }

export class ServerTddLoopStatusSource implements TddLoopStatusSource {
  private selected?: Session;
  private owner?: LocalClient;
  private epoch = 0;
  private disposed = false;
  constructor(private readonly cwd:string|undefined, private readonly entry:()=>string, private readonly trusted:()=>boolean) {}

  async read() {
    if (this.disposed || !this.cwd || !this.trusted()) { this.release(); return; }
    const epoch = this.epoch;
    const {client} = (await connectServer(this.entry()))!;
    try {
      const projectHandle = await openProject(client,this.cwd,'blackbox',['observe','execute'],'Read TDD status');
      const sessions: Session[] = [];
      let cursor: string | undefined;
      do {
        const page:Page = await client.call('session.list',{projectHandle,cursor});
        sessions.push(...page.items.filter(item=>item.hasTdd));
        cursor = page.nextCursor;
      } while (cursor);
      const current = sessions.find(item=>item.sessionId===this.selected?.sessionId && item.generation===this.selected.generation)
        ?? (sessions.length === 1 ? sessions[0] : undefined);
      if (epoch !== this.epoch) return;
      if (!current) { this.release(); return; }
      const status = await client.call<{generation:string;tdd:unknown}>('tdd.status',{projectHandle,sessionId:current.sessionId,input:{}});
      if (epoch !== this.epoch) return;
      if (status.generation !== current.generation) { this.release(); return; }
      if (this.selected && (this.selected.sessionId !== current.sessionId || this.selected.generation !== current.generation)) this.release();
      this.selected=current;
      return normalizeSnapshot(status.tdd);
    } finally { client.close(); }
  }

  async takeOver() {
    if (this.disposed || !this.trusted() || !this.cwd || !this.selected) throw new Error('Open a single active TDD session before taking control.');
    if (this.owner) return;
    const epoch = this.epoch;
    const {sessionId,generation} = this.selected;
    const {client} = (await connectServer(this.entry()))!;
    try {
      const projectHandle = await openProject(client,this.cwd,'blackbox',['observe','execute','control'],'Take control of TDD');
      await client.call('tdd.takeOver',{projectHandle,sessionId,generation,operationId:randomUUID()});
      if (epoch !== this.epoch || !this.trusted()) { client.close(); throw new Error('TDD selection changed.'); }
      this.owner=client;
      client.once('disconnect',()=>{if(this.owner===client)this.owner=undefined;});
    } catch (error) {client.close();throw error;}
  }
  release() {
    this.epoch++;
    this.selected = undefined;
    this.owner?.close();
    this.owner = undefined;
  }
  dispose() { this.disposed = true; this.release(); }
}
