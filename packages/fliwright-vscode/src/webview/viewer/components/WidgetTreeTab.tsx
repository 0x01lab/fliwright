// packages/fliwright-vscode/src/webview/viewer/components/WidgetTreeTab.tsx
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import type { ViewerInbound } from '../types.js';
import type { Selection } from '../artifacts.js';
import { vscode } from '../host.js';
import { JsonTree } from './JsonTree.js';
import { Input } from '../../components/ui/input.js';
import { ScrollArea } from '../../components/ui/scroll-area.js';

export function WidgetTreeTab({ selection, evidenceId }: { selection: Selection; evidenceId: string }): JSX.Element {
  const [query, setQuery] = useState('');
  const inline = selection.step?.widgetTree;
  const path = selection.snapshotPath;
  const [fetched, setFetched] = useState<{ path: string; evidenceId: string; data: unknown } | null>(null);

  // Action steps carry the widget tree inline; timeline snapshots are fetched
  // lazily from the host (keeps the initial run payload lean).
  useEffect(() => {
    if (inline !== undefined || !path) { setFetched(null); return; }
    setFetched(null);
    const onMsg = (e: MessageEvent<ViewerInbound>) => {
      const m = e.data;
      if (m?.type === 'snapshot' && m.path === path && m.evidenceId === evidenceId) {
        setFetched({ path, evidenceId, data: m.data });
      }
    };
    window.addEventListener('message', onMsg);
    vscode.postMessage({ type: 'requestSnapshot', path, evidenceId });
    return () => window.removeEventListener('message', onMsg);
  }, [inline, path, evidenceId]);

  const data = inline !== undefined ? inline : (fetched?.path === path && fetched?.evidenceId === evidenceId ? fetched.data : undefined);

  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <div className="relative shrink-0">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" placeholder="Search tree…" value={query} onChange={e => setQuery(e.target.value)} className="pl-7" />
      </div>
      <ScrollArea className="flex-1">
        {data === undefined || data === null ? (
          <div className="text-muted-foreground">{selection.surface === 'native' ? 'No native snapshot captured for this step.' : 'No widget snapshot captured for this step.'}</div>
        ) : (
          <JsonTree data={data} query={query} />
        )}
      </ScrollArea>
    </div>
  );
}
