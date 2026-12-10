import React, { useState, type FormEvent } from 'react';
import { Settings2 } from 'lucide-react';
import type { ProjectWorkerBinding } from '../catalog-scan-status.js';
import { api } from './data.js';
import { useResource } from './query.js';
import { Alert } from './components/ui/alert.js';
import { Badge } from './components/ui/badge.js';
import { Button } from './components/ui/button.js';
import { Card } from './components/ui/card.js';
import { Checkbox } from './components/ui/checkbox.js';
import { DialogFooter } from './components/ui/dialog.js';
import { ListSkeleton } from './ListTable.js';

const healthLabels = { healthy: '在线', offline: '已离线', unseen: '尚未连接', quarantined: '已隔离' };

export function useProjectWorkers(projectId: string) {
  const path = `/api/projects/${encodeURIComponent(projectId)}/workers`;
  const workers = useResource<ProjectWorkerBinding[]>(path, 5000);
  async function save(workerIds: string[], expectedWorkerIds: string[]) {
    workers.update(await api<ProjectWorkerBinding[]>(path, 'PUT', { workerIds, expectedWorkerIds }));
  }
  return { ...workers, save };
}

export function ProjectWorkers({ workers, onEdit, busy }: {
  workers: ReturnType<typeof useProjectWorkers>;
  onEdit?: (trigger: HTMLButtonElement) => void;
  busy: boolean;
}) {
  const { data, error, reload } = workers;
  const bound = data?.filter(worker => worker.bound) ?? [];
  return <Card asChild><section aria-label="绑定 Worker" className="space-y-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3>绑定 Worker</h3>
      {onEdit && <Button variant="outline" size="sm" disabled={busy || !data?.length || !!error} onClick={event => onEdit(event.currentTarget)}><Settings2 />选择 Worker</Button>}
    </div>
    {error && <Alert role="alert">{error}<Button variant="ghost" size="sm" onClick={reload}>重试</Button></Alert>}
    {!data && !error && <ListSkeleton rows={2} className="p-0" loadingLabel="正在读取 Worker…" />}
    {data && (bound.length ? <ul className="divide-y">{bound.map(worker => <li key={worker.id} className="flex flex-wrap items-center gap-2 py-2">
      <span className="wrap-anywhere font-medium">{worker.id}</span><Badge variant="secondary">{healthLabels[worker.health]}</Badge>{worker.paused && <Badge variant="secondary">执行调度已暂停</Badge>}
    </li>)}</ul> : <p className="text-muted-foreground">{data.length ? '尚未绑定 Worker' : '尚无已注册的 Worker'}</p>)}
  </section></Card>;
}

export function ProjectWorkerEditor({ workers, saveBindings, close, busy, busyChanged }: {
  workers: ProjectWorkerBinding[];
  saveBindings: (selected: string[], original: string[]) => Promise<void>;
  close: () => void;
  busy: boolean;
  busyChanged: (busy: boolean) => void;
}) {
  const [original] = useState(() => workers.filter(worker => worker.bound).map(worker => worker.id));
  const [selected, setSelected] = useState(original);
  const [saveError, setSaveError] = useState('');
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    busyChanged(true);
    setSaveError('');
    try {
      await saveBindings(selected, original);
      close();
    } catch (error) {
      setSaveError((error as Error).message);
    } finally {
      busyChanged(false);
    }
  }
  return <form onSubmit={save}>
    <div className="space-y-2 p-4">
      {saveError && <Alert role="alert" variant="destructive">{saveError}</Alert>}
      <fieldset disabled={busy} className="space-y-1">
        <legend className="sr-only">项目 Worker</legend>
        {workers.map(worker => <label key={worker.id} className="flex flex-wrap items-center gap-2 rounded-md px-2 py-2 hover:bg-muted">
          <Checkbox aria-label={worker.id} checked={selected.includes(worker.id)} onCheckedChange={checked => {
            setSelected(checked === true ? [...selected, worker.id] : selected.filter(id => id !== worker.id));
          }} />
          <span className="min-w-0 flex-1 wrap-anywhere">{worker.id}</span><span className="text-xs text-muted-foreground">{healthLabels[worker.health]}</span>
        </label>)}
      </fieldset>
    </div>
    <DialogFooter className="border-t p-3">
      <Button type="button" variant="ghost" disabled={busy} onClick={close}>取消</Button>
      <Button type="submit" disabled={busy}>{busy ? '保存中…' : '保存绑定'}</Button>
    </DialogFooter>
  </form>;
}
