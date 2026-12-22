import { Input } from './components/ui/input.js';
import React, { useEffect, useState } from 'react';
import type { CatalogScan, TestCatalog } from '@fliwright/cloud-protocol';
import type { PlanCase } from '../test-plan-contracts.js';
import { Alert } from './components/ui/alert.js';
import { Button } from './components/ui/button.js';
import { api } from './data.js';
import { useRefreshScanActivity } from './scan-activity.js';
import { useResource } from './query.js';

export function ScanBranch({ projectId, branch, role, reload, hasCatalog, emptyMessage, onSyncing, onSynced }: {
  projectId: string; branch: string; role?: string; reload: () => Promise<unknown>; hasCatalog: boolean; emptyMessage?: string;
  onSyncing?: (syncing: boolean) => void; onSynced?: (scanId: string) => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const refreshActivity = useRefreshScanActivity();
  const [scanId, setScanId] = useState('');
  const [error, setError] = useState('');
  const path = `/api/projects/${projectId}/scans`;
  const scan = useResource<CatalogScan>(`${path}/${scanId}`, 3000, Boolean(scanId));
  const status = scan.data?.scanId === scanId ? scan.data.status : undefined;
  useEffect(() => {
    if (status === 'ready') {
      onSynced?.(scanId);
      setSubmitting(true);
      setScanId('');
      void reload().finally(() => {
        setSubmitting(false);
        onSyncing?.(false);
      });
    }
    if (status === 'cancelled' || status === 'failed') {
      setError(scan.data?.errorSummary || (status === 'cancelled' ? '扫描已取消' : '扫描失败'));
      setScanId('');
      onSyncing?.(false);
    }
  }, [status, scanId, scan.data?.errorSummary, reload, onSynced, onSyncing]);
  async function startScan() {
    setSubmitting(true);
    onSyncing?.(true);
    setError('');
    try {
      const job = await api<CatalogScan>(path, 'POST', { branch });
      setScanId(job.scanId);
      void refreshActivity();
    } catch (cause) {
      setError((cause as Error).message);
      onSyncing?.(false);
    }
    finally { setSubmitting(false); }
  }
  const canScan = role === 'admin' || role === 'operator';
  const message = submitting ? '正在同步分支目录…'
    : scanId ? (status === 'running' ? '扫描中…' : '扫描已排队…')
    : emptyMessage ?? (hasCatalog ? undefined : `分支 ${branch} 暂无可用的测试目录。`);
  const problem = error || (scanId && scan.error);
  return <div className="grid justify-items-start gap-2">
    {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    {canScan && <Button type="button" variant="secondary" disabled={submitting || Boolean(scanId)} onClick={() => void startScan()}>
      {hasCatalog ? '同步此分支' : '扫描此分支'}
    </Button>}
    {role && !canScan && message && <p className="text-xs text-muted-foreground">请联系有扫描权限的项目成员扫描此分支。</p>}
    {problem && <Alert variant="destructive">{problem}</Alert>}
  </div>;
}

export function BranchCatalogCases({ catalog, entries, add }: { catalog: TestCatalog; entries: PlanCase[]; add: (cases: PlanCase[]) => void }) {
  const [selected, setSelected] = useState(new Set<string>());
  const [search, setSearch] = useState('');
  const included = new Set(entries.map(entry => entry.caseKey));
  for (const { binding } of entries) if (binding && 'caseId' in binding) included.add(binding.caseId);
  const choices = new Map<string, { suite: string; title: string; duplicateIndex: number }>();
  for (const suite of catalog.suites) {
    for (const entry of suite.cases) {
      if (!choices.has(entry.caseId)) choices.set(entry.caseId, { suite: suite.id, title: entry.titlePath.join(' › '), duplicateIndex: entry.duplicateIndex });
    }
  }
  const term = search.trim().toLowerCase();
  const visible = [...choices].filter(([, item]) => `${item.suite} ${item.title}`.toLowerCase().includes(term));
  const available = visible.map(([id]) => id).filter(id => !included.has(id));
  const pending = [...selected].filter(id => choices.has(id) && !included.has(id));
  const marked = available.filter(id => selected.has(id)).length;
  function toggle(id: string, checked: boolean) {
    const next = new Set(selected);
    if (checked) next.add(id); else next.delete(id);
    setSelected(next);
  }
  function addSelected() {
    add(pending.map(caseId => {
      const { title, suite } = choices.get(caseId)!;
      return { caseKey: caseId, binding: { caseId }, title, module: suite, version: '1', required: true, method: 'automated', criteria: [] };
    }));
    setSelected(new Set());
  }
  return <fieldset className="grid min-w-0 gap-2">
    <legend className="mb-2 break-all text-sm font-medium">{catalog.branch} · <code title={catalog.commit}>{catalog.commit.slice(0, 12)}</code> · {new Date(catalog.createdAt).toLocaleString('zh-CN')} · {choices.size} 条目录用例</legend>
    {choices.size ? <>
      <Input type="search" aria-label="搜索目录用例" placeholder="搜索编号、名称或套件" value={search}
        onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} onChange={event => setSearch(event.target.value)} />
      <label className="flex items-center gap-2"><input type="checkbox" disabled={!available.length}
        checked={available.length > 0 && marked === available.length} ref={el => { if (el) el.indeterminate = marked > 0 && marked < available.length; }}
        onChange={event => {
          const next = new Set(selected);
          for (const id of available) if (event.target.checked) next.add(id); else next.delete(id);
          setSelected(next);
        }} />{term ? `全选匹配用例（${available.length}）` : '全选可加入用例'}</label>
      <div className="grid max-h-64 gap-1 overflow-y-auto rounded bg-muted/40 p-2">
        {visible.map(([id, item]) => <label key={id} className="flex items-start gap-2 break-words"><input type="checkbox" className="mt-1" disabled={included.has(id)}
          checked={included.has(id) || selected.has(id)} onChange={event => toggle(id, event.target.checked)} />
          <span>{item.suite} · {item.title}{item.duplicateIndex > 0 && ` #${item.duplicateIndex + 1}`}{included.has(id) && '（已加入）'}</span>
        </label>)}
      </div>
      <Button type="button" variant="secondary" className="w-fit" disabled={!pending.length || entries.length + pending.length > 2000} onClick={addSelected}>加入所选用例（{pending.length}）</Button>
      {entries.length + pending.length > 2000 && <p role="status">每个计划最多可加入 2000 条用例，请减少所选用例。</p>}
    </> : <p role="status" className="text-sm text-muted-foreground">本次扫描未发现测试用例。</p>}
  </fieldset>;
}
