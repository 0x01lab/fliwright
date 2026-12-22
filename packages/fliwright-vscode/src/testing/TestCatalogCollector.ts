import { connectServer, openProject } from '@fliwright/client';
import { catalogTree } from './TestCatalogTree.js';
import { fileURLToPath } from 'node:url';
import type { CollectedFile } from './TestCatalogTree.js';

interface CollectionRequest {
  cwd: string;
  file: string;
  signal?: AbortSignal;
  resolve(value: CollectedFile): void;
  reject(reason: Error): void;
  abort(): void;
}
interface BatchFile extends CollectedFile { error?: string; }
interface BatchResult { files: Record<string, BatchFile>; runnable?: boolean; platform?: 'ios' | 'android'; }
interface Selection { testPattern?: string; testName?: string; }

/** Collect through the project Worker on the shared Server. */
export class TestCatalogCollector {
  private readonly queue: CollectionRequest[] = [];
  private active = false;
  private scheduled: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private readonly entry = new URL('./local/dist/session/server.js', import.meta.url),
    private readonly timeoutMs = 30_000,
  ) {}

  collect(cwd: string, file: string, signal?: AbortSignal): Promise<CollectedFile> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new Error('Test collection aborted')); return; }
      const request: CollectionRequest = { cwd, file, signal, resolve, reject,
        abort: () => reject(new Error('Test collection aborted')) };
      signal?.addEventListener('abort', request.abort, { once: true });
      this.queue.push(request);
      this.schedule();
    });
  }

  private schedule(): void {
    if (this.active || this.scheduled || !this.queue.length) return;
    // A tree expansion can request many files in one event-loop turn.
    this.scheduled = setTimeout(() => { this.scheduled = undefined; void this.drain(); }, 40);
  }

  private async drain(): Promise<void> {
    const waiting = this.queue.splice(0);
    const pending = waiting.filter(request => !request.signal?.aborted);
    for (const request of waiting) if (request.signal?.aborted) request.signal.removeEventListener('abort', request.abort);
    if (!pending.length) return;
    const cwd = pending[0].cwd;
    const batch: CollectionRequest[] = [];
    for (const request of pending) {
      if (request.cwd === cwd && batch.length < 32) batch.push(request);
      else this.queue.push(request);
    }
    this.active = true;
    const controller = new AbortController();
    const cancelBatch = () => {
      if (batch.every(request => request.signal?.aborted)) controller.abort();
    };
    for (const request of batch) request.signal?.addEventListener('abort', cancelBatch);
    try {
      const result = await this.runBatch(cwd, [...new Set(batch.map(request => request.file))], controller.signal);
      for (const request of batch) {
        if (request.signal?.aborted) continue;
        const file = result.files[request.file];
        if (file?.error) request.reject(new Error(file.error));
        else if (!file || !Array.isArray(file.nodes)) request.reject(new Error('Missing test collection response'));
        else request.resolve({ nodes: file.nodes });
      }
    } catch (error) {
      for (const request of batch) request.reject(error instanceof Error ? error : new Error(String(error)));
    } finally {
      for (const request of batch) {
        request.signal?.removeEventListener('abort', request.abort);
        request.signal?.removeEventListener('abort', cancelBatch);
      }
      this.active = false;
      this.schedule();
    }
  }

  async runSelection(cwd: string, selection: Selection, signal: AbortSignal) {
    const { runnable, platform } = await this.runBatch(cwd, [], signal, selection);
    return { runnable, platform };
  }

  private async runBatch(cwd: string, files: string[], signal: AbortSignal, selection?: Selection): Promise<BatchResult> {
    if (signal.aborted) throw new Error('Test collection aborted');
    const {client} = (await connectServer(fileURLToPath(this.entry)))!;
    const close = () => client.close();
    signal.addEventListener('abort',close,{once:true});
    try {
      if (signal.aborted) throw new Error('Test collection aborted');
      const projectHandle = await openProject(client,cwd,'blackbox',['observe','execute'],'Collect tests');
      if (selection) return await client.call<BatchResult>('tests.catalog',{projectHandle,selection},this.timeoutMs);
      const patterns = files.map(file=>file.replace(/([*?\[\]{}()!+@])/g,'\\$1'));
      type File = {file:string;errors:string[];cases:Parameters<typeof catalogTree>[0]};
      const catalog = await client.call<{files:File[]}>('tests.catalog',{projectHandle,patterns},this.timeoutMs);
      const indexed = new Map(catalog.files.map(item=>[item.file,item]));
      return {files:Object.fromEntries(files.map(path=>{
        const file=indexed.get(path);
        return [path,file?.errors.length ? {nodes:[],error:file.errors.join('\n')} : catalogTree(file?.cases ?? [])];
      }))};
    } catch(error) {
      if(signal.aborted) throw new Error('Test collection aborted');
      if (error instanceof Error && /timeout|deadline/i.test(error.message)) throw new Error('Test collection timed out');
      throw error;
    } finally {signal.removeEventListener('abort',close); client.close();}
  }
}
