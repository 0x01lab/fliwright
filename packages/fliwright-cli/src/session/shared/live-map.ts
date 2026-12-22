import { watch, type FSWatcher } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createSourcePlan, resolveFliwrightRuntimeRoot } from '@fliwright/core';
import { discoveryWorkspace } from '../../commands/discovery-access.js';

async function analyze(cwd: string, signal: AbortSignal) {
  const workspace = await discoveryWorkspace(cwd, { mode: 'whitebox', trustProject: true }, signal);
  const draft = await createSourcePlan(workspace, [], { diagnostics: false }, signal);
  const ids = new Map(draft.pages.map(page => [page.id, page.location]));
  const pages = draft.pages.map(({ location, title, widgets, visual, navigation }) =>
    ({ location, title, widgets, visual, navigation }));
  const edges = draft.entries.flatMap(entry => entry.kind === 'navigation' && entry.from.length === 1 && entry.to.length === 1
    ? [{ from: ids.get(entry.from[0]), to: ids.get(entry.to[0]) }] : []);
  return { revision: draft.revision, pages, edges };
}

/** Scoped to the authorized project handle. Notebook writes never invalidate the Dart index. */
export class LiveMap {
  private watchers: FSWatcher[] = [];
  private timer?: NodeJS.Timeout;
  private cached?: Promise<Awaited<ReturnType<typeof analyze>>>;
  private abort = new AbortController();
  constructor(private cwd: string, private changed: () => void) {
    const root = join(resolveFliwrightRuntimeRoot({ projectRoot: cwd }), 'exploration');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    this.listen(root, false);
    this.listen(cwd, true);
  }
  private listen(root: string, source: boolean) {
    const watcher = watch(root, { recursive: true, persistent: false }, (_, file) => {
      if (file && !(source ? /(^|\/)lib\/.*\.dart$|^pubspec\.yaml$|^\.git\/HEAD$/.test(file) : /(^|\/)map\.json$/.test(file))) return;
      if (source) this.cached = undefined;
      clearTimeout(this.timer);
      this.timer = setTimeout(this.changed, source ? 350 : 60);
    });
    watcher.on('error', () => { this.cached = undefined; watcher.close(); this.changed(); });
    this.watchers.push(watcher);
  }
  read() {
    return this.cached ??= analyze(this.cwd, this.abort.signal).catch(error => {
      if (error instanceof Error && error.message.startsWith('No Dart sources found')) return { revision: '', pages: [], edges: [] };
      this.cached = undefined;
      throw error;
    });
  }
  close() {
    clearTimeout(this.timer);
    this.abort.abort();
    for (const watcher of this.watchers) watcher.close();
  }
}
