import React, { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ChevronRight, FileUp, FolderOpen, Layers, ListChecks, Plus, Settings2, Target, Trash2 } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs.js';
import type { Project, TestCatalog } from '@fliwright/cloud-protocol';
import type { PlanRevision, RegressionRevision } from '../PlanScope.js';
import type { PlanCase, PlanConfiguration, PlanSource, TestPlanDefinition } from '../test-plan-contracts.js';
import { resolvePlanCheck } from '../test-plan-configurations.js';
import { api } from './data.js';
import { useResource } from './query.js';
import { BranchCatalogCases, ScanBranch } from './BranchCatalogCases.js';
import { Alert } from './components/ui/alert.js';
import { Button } from './components/ui/button.js';
import { Card } from './components/ui/card.js';
import { WorkspacePanelHeader } from './WorkspaceSplit.js';
import { NativeSelect } from './components/ui/native-select.js';
import { Input } from './components/ui/input.js';
import { Textarea } from './components/ui/textarea.js';

export const kinds = { sprint: '迭代', release: '发版', regression: '持续回归' };
export const methods = { automated: '自动化', manual: '人工', either: '人工或自动化' };
const sourceKinds = { requirement: '需求', defect: '缺陷', additional: '补充验证' };
const editAt = <T,>(entries: T[], index: number, value: T) => entries.map((entry, i) => i === index ? value : entry);
const without = <T,>(entries: T[], index: number) => entries.filter((_, i) => i !== index);
const newKey = () => crypto.randomUUID();
const newCase = (): PlanCase => ({ caseKey: newKey(), title: '', version: '1', required: true, method: 'manual', criteria: [] });
const newConfig = (): PlanConfiguration => ({ id: newKey(), name: 'iOS', platform: 'ios', environment: '' });
const newPlan = (): TestPlanDefinition => ({ name: '', kind: 'sprint', configurations: [newConfig()], sources: [], cases: [], regressionSets: [] });

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-sm"><span className="text-muted-foreground">{label}</span>{children}</label>;
}
export function PlanError({ error }: { error?: string }) {
  return error ? <Alert variant="destructive">{error}</Alert> : null;
}
export function PlanSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <Card className="grid gap-3 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">{title}</h2>{action}</div>{children}</Card>;
}

export function PlanBlock({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="plan-block">
    <div className="workspace-strip plan-block-header"><h2>{title}</h2>{action}</div>
    <div className="plan-block-body">{children}</div>
  </section>;
}

export function CaseEditor({ entry, change, remove, configs, sources, hidden, expandedByDefault }: {
  expandedByDefault?: boolean;
  entry: PlanCase; hidden: boolean; change: (value: PlanCase) => void; remove: () => void; configs?: PlanConfiguration[]; sources?: PlanSource[];
}) {
  const [expanded, setExpanded] = useState(expandedByDefault || !entry.title);
  return <details className="plan-entry" hidden={hidden && !!entry.title && !!entry.version} open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><ChevronRight aria-hidden="true" /><span>{entry.title || '新验证用例'}</span>
      {entry.module && <small>{entry.module}</small>}<small>{methods[entry.method]}</small>
    </summary>
    {(expanded || !entry.title || !entry.version) && <div className="plan-entry-fields">
      <div className="mt-2 grid gap-2 @min-[28rem]:grid-cols-2">
        <Field label="用例名称"><Input autoFocus={!entry.title} required value={entry.title} onChange={event => change({ ...entry, title: event.target.value })} /></Field>
        <Field label="功能模块"><Input value={entry.module ?? ''} onChange={event => change({ ...entry, module: event.target.value || undefined })} /></Field>
        <Field label="验证方式"><NativeSelect value={entry.method} onChange={event => change({ ...entry, method: event.target.value as PlanCase['method'] })}>
          {Object.entries(methods).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </NativeSelect></Field>
        <Field label="用例版本"><Input required value={entry.version} onChange={event => change({ ...entry, version: event.target.value })} /></Field>
        {entry.method !== 'manual' && <Field label="Catalog 用例 ID 或 file + title 绑定">
          {'file' in (entry.binding ?? {}) ? <span className="break-all rounded bg-muted p-2">{JSON.stringify(entry.binding)} <Button type="button" variant="ghost" onClick={() => change({ ...entry, binding: undefined })}>解除绑定</Button></span>
            : <Input value={entry.binding && 'caseId' in entry.binding ? entry.binding.caseId : ''} onChange={event => change({ ...entry, binding: event.target.value.trim() ? { caseId: event.target.value.trim() } : undefined })} />}
        </Field>}
        <Field label="用例步骤"><Textarea value={entry.steps ?? ''} onChange={event => change({ ...entry, steps: event.target.value || undefined })} /></Field>
        <Field label="预期结果"><Textarea value={entry.expected ?? ''} onChange={event => change({ ...entry, expected: event.target.value || undefined })} /></Field>
      </div>
      <div className="my-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-1"><input type="checkbox" checked={entry.required} onChange={event => change({ ...entry, required: event.target.checked })} />必测</label>
        {configs?.length ? <fieldset className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-1">
          <legend className="text-muted-foreground">运行配置（不选则适用全部）</legend>
          {configs.map(config => <label key={config.id} className="flex items-center gap-1 wrap-anywhere">
            <input type="checkbox" checked={entry.configurations?.includes(config.id) ?? false} onChange={event => {
              const ids = new Set(entry.configurations);
              if (event.target.checked) ids.add(config.id); else ids.delete(config.id);
              change({ ...entry, configurations: ids.size ? [...ids] : undefined });
            }} />{config.name} · {config.environment}
          </label>)}
        </fieldset> : null}
        <Button type="button" variant="ghost" onClick={remove}>移除用例</Button>
      </div>
      {sources?.some(source => source.criteria.length) && <fieldset className="grid gap-1">
        <legend className="text-muted-foreground">关联验收标准</legend>
        {sources.flatMap(source => source.criteria.map(criterion => {
          const selected = entry.criteria.some(ref => ref.sourceId === source.id && ref.criterionId === criterion.id);
          return <label key={`${source.id}/${criterion.id}`} className="flex items-start gap-2 break-words"><input type="checkbox" className="mt-1" checked={selected}
            onChange={() => change({ ...entry, criteria: selected ? entry.criteria.filter(ref => ref.sourceId !== source.id || ref.criterionId !== criterion.id) : [...entry.criteria, { sourceId: source.id, criterionId: criterion.id }] })} />
            <span>{source.title} · {criterion.text}</span></label>;
        }))}
      </fieldset>}
    </div>}
  </details>;
}

function CatalogPicker({ catalogs, add }: { catalogs: TestCatalog[]; add: (entry: PlanCase) => void }) {
  const [catalogId, setCatalog] = useState('');
  const [match, setMatch] = useState('');
  const catalog = catalogs.find(item => item.catalogId === catalogId) ?? catalogs[0];
  const catalogCases = catalog?.suites.flatMap(suite => suite.cases.map(entry => ({ ...entry, suite: suite.id, key: `${suite.id}/${entry.caseId}` }))) ?? [];
  const selected = catalogCases.find(entry => entry.key === match);
  return <div className="grid items-end gap-2 @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
    <Field label="目录来源版本"><NativeSelect value={catalog?.catalogId ?? ''} onChange={event => { setCatalog(event.target.value); setMatch(''); }}>
      {!catalogs.length && <option value="">暂无已扫描版本</option>}{catalogs.map(item => <option key={item.catalogId} value={item.catalogId}>{item.branch ? `${item.branch} · ` : ''}{item.commit.slice(0, 10)}</option>)}
    </NativeSelect></Field>
    <Field label="目录用例"><NativeSelect value={match} onChange={event => setMatch(event.target.value)}>
      <option value="">选择用例</option>{catalogCases.map(entry => <option key={entry.key} value={entry.key}>{entry.suite} · {entry.titlePath.join(' › ')}{entry.duplicateIndex ? ` #${entry.duplicateIndex + 1}` : ''}</option>)}
    </NativeSelect></Field>
    <Button type="button" variant="secondary" disabled={!selected} onClick={() => {
      if (!selected) return;
      add({ ...newCase(), caseKey: selected.caseId, title: selected.titlePath.join(' › '), module: selected.suite,
        method: 'automated', binding: { caseId: selected.caseId } });
      setMatch('');
    }}>加入目录用例</Button>
  </div>;
}

function Cases({ projectId, entries, change, configs, sources, branch, configRevision }: {
  projectId: string; entries: PlanCase[]; change: (entries: PlanCase[]) => void; configs?: PlanConfiguration[]; sources?: PlanSource[]; branch?: string; configRevision?: number;
}) {
  const { data, error, reload } = useResource<TestCatalog[]>(`/api/projects/${projectId}/catalogs`);
  const catalogs = data?.filter(catalog => catalog.status === 'ready') ?? [];
  const latest = branch && catalogs.find(catalog => catalog.branch === branch && catalog.configRevision === configRevision);
  const user = useResource<{ role: string }>('/api/me', 0, Boolean(branch && data));
  const missingBindings = latest ? entries.filter(({ caseKey, method, binding }) =>
    method !== 'manual' && binding && !resolvePlanCheck({ id: caseKey, method, binding }, latest).selection) : [];
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const matches = (entry: PlanCase) => `${entry.module ?? ''} ${entry.title}`.toLowerCase().includes(term);
  const hasMatches = entries.some(entry => !entry.title || !entry.version || matches(entry));
  return <PlanBlock title={configs ? '计划用例' : '回归用例'} action={<div className="plan-actions">
    <Button variant="secondary" onClick={() => { setSearch(''); change([...entries, newCase()]); }}><Plus aria-hidden="true" />新增人工用例</Button>
  </div>}>

    <details className="plan-entry plan-catalog" open={!entries.length}>
      <summary><ChevronRight aria-hidden="true" /><FolderOpen aria-hidden="true" /><span>{branch ? '从分支目录加入' : '从测试目录加入'}</span>
        {latest && <small>{latest.commit.slice(0, 10)}</small>}
      </summary>
      <div className="grid min-w-0 gap-2 py-2">
        {branch && data && configRevision && <>
          <ScanBranch key={branch} projectId={projectId} branch={branch} role={user.data?.role} reload={reload} hasCatalog={Boolean(latest)} />
          <PlanError error={user.error} />
        </>}
        {error ? <><PlanError error={error} /><Button type="button" variant="secondary" onClick={reload}>重新读取目录</Button></>
          : !data || (branch && !configRevision) ? <p role="status">正在读取测试目录…</p>
          : latest ? <BranchCatalogCases key={latest.catalogId} catalog={latest} entries={entries} add={cases => change([...entries, ...cases])} />
          : !branch && <CatalogPicker catalogs={catalogs} add={entry => {
            if (!entries.some(existing => existing.caseKey === entry.caseKey)) change([...entries, entry]);
          }} />}
      </div>
    </details>
    {missingBindings.length > 0 && <details className="text-muted-foreground">
      <summary className="cursor-pointer">当前目录中找不到绑定（{missingBindings.length} 项）</summary>
      <ul className="list-disc ps-5">{missingBindings.map(entry => <li key={entry.caseKey}>{entry.title}</li>)}</ul>
    </details>}
    {entries.length ? <>
      <Input type="search" aria-label="搜索计划用例" placeholder="搜索用例名称或模块…" value={search}
        onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} onChange={event => setSearch(event.target.value)} />
      <div className="plan-entries">
        {entries.map((entry, index) => <CaseEditor key={entry.caseKey} entry={entry} configs={configs} sources={sources}
          hidden={!matches(entry)} change={value => change(editAt(entries, index, value))} remove={() => change(without(entries, index))} />)}
      </div>
      {!hasMatches && <p role="status">没有匹配的用例。</p>}
    </> : <p className="text-muted-foreground">还没有单独加入的用例。可从目录选择或新增人工用例。</p>}
  </PlanBlock>;
}

function Configurations({ items, change }: { items: PlanConfiguration[]; change: (items: PlanConfiguration[]) => void }) {
  return <PlanBlock title="运行配置" action={<Button type="button" variant="secondary" onClick={() => change([...items, { ...newConfig(), name: 'Android', platform: 'android' }])}><Plus aria-hidden="true" />添加配置</Button>}>
    {items.map((item, index) => {
      const set = (value: Partial<PlanConfiguration>) => change(editAt(items, index, { ...item, ...value }));
      return <div key={item.id} className="plan-config-row">
        <Field label="配置名称"><Input required value={item.name} onChange={event => set({ name: event.target.value })} /></Field>
        <Field label="平台"><NativeSelect value={item.platform} onChange={event => set({ platform: event.target.value as PlanConfiguration['platform'] })}><option value="ios">iOS</option><option value="android">Android</option></NativeSelect></Field>
        <Field label="环境"><Input required placeholder="例如 staging" value={item.environment} onChange={event => set({ environment: event.target.value })} /></Field>
        <Field label="场景名称（可选）"><Input value={item.scenario ?? ''} onChange={event => set({ scenario: event.target.value.trim() || undefined })} /></Field>
        {items.length > 1 && <Button variant="ghost" size="icon" aria-label={`移除配置 ${item.name}`} title="移除配置" onClick={() => change(without(items, index))}><Trash2 aria-hidden="true" /></Button>}
      </div>;
    })}
  </PlanBlock>;
}

function Sources({ items, change, importPlan, importing }: { items: PlanSource[]; change: (items: PlanSource[]) => void; importPlan: (file: File) => void; importing: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null);
  return <PlanBlock title="验收来源" action={<div className="plan-actions">
    <input ref={fileInput} type="file" hidden accept=".json,application/json" onChange={event => {
      const file = event.target.files?.[0];
      if (file) importPlan(file);
      event.target.value = '';
    }} />
    <Button variant="ghost" disabled={importing} onClick={() => fileInput.current?.click()}><FileUp aria-hidden="true" />导入 GitLab plan.json</Button>
    <Button variant="secondary" onClick={() => change([...items, { id: newKey(), title: '', kind: 'requirement', criteria: [], openQuestions: [] }])}><Plus aria-hidden="true" />添加来源</Button>
  </div>}>
    {!items.length && <p className="text-muted-foreground">可加入本轮的 Story、缺陷与验收标准。</p>}
    {items.map((item, index) => {
      const set = (value: Partial<PlanSource>) => change(editAt(items, index, { ...item, ...value }));
      return <details key={item.id} className="plan-entry" open>
        <summary><ChevronRight aria-hidden="true" /><span>{item.title || '新验证来源'}</span><small>{sourceKinds[item.kind]} · {item.criteria.length} 条标准</small></summary>
        <div className="my-2 grid gap-2 @min-[28rem]:grid-cols-2">
          <Field label="来源名称"><Input autoFocus={!item.title} required value={item.title} onChange={event => set({ title: event.target.value })} /></Field>
          <Field label="类型"><NativeSelect value={item.kind} onChange={event => set({ kind: event.target.value as PlanSource['kind'] })}>{Object.entries(sourceKinds).map(([key, name]) => <option value={key} key={key}>{name}</option>)}</NativeSelect></Field>
          <Field label="需求或缺陷链接（可选）"><Input type="url" value={item.url ?? ''} onChange={event => set({ url: event.target.value || undefined })} /></Field>
          <Field label="未解决问题（每行一项）"><Textarea defaultValue={item.openQuestions.join('\n')} onChange={event => set({ openQuestions: event.target.value.split('\n').filter(line => line.trim()) })} /></Field>
        </div>
        <div className="grid gap-2">
          {item.criteria.map((criterion, i) => <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-2" key={criterion.id}>
            <Field label="验收标准"><Input required value={criterion.text} onChange={event => set({ criteria: editAt(item.criteria, i, { ...criterion, text: event.target.value }) })} /></Field>
            <label className="flex min-h-7 items-center gap-1"><input type="checkbox" checked={criterion.required} onChange={event => set({ criteria: editAt(item.criteria, i, { ...criterion, required: event.target.checked }) })} />必测</label>
            <Button type="button" variant="ghost" onClick={() => set({ criteria: without(item.criteria, i) })}>移除</Button>
          </div>)}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => set({ criteria: [...item.criteria, { id: newKey(), text: '', required: true }] })}>添加验收标准</Button>
            <Button type="button" variant="ghost" onClick={() => change(without(items, index))}>移除来源</Button>
          </div>
        </div>
      </details>;
    })}
  </PlanBlock>;
}

export function TestPlanEditor({ projectId, projectName, plan, done, cancel, initialTab }: { initialTab?: 'settings' | 'sources' | 'cases' | 'sets'; projectId: string; projectName?: string; plan?: PlanRevision; done: (plan: PlanRevision) => void; cancel: () => void }) {
  const { data: project, error: projectError, reload: reloadProject } = useResource<Project>(`/api/projects/${projectId}`);
  const [draft, setDraft] = useState<TestPlanDefinition>(() => {
    if (!plan) return newPlan();
    const { id, projectId: _, revision, author, createdAt, checks, ...definition } = plan;
    return definition;
  });
  const { data: sets, error: setsError } = useResource<RegressionRevision[]>(`/api/projects/${projectId}/regression-sets`);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<string>(initialTab ?? (plan && !plan.branch && !plan.checks.length ? 'cases' : 'settings'));
  const [importing, setImporting] = useState(false);
  const submitting = useRef(false);
  const basePath = `/api/projects/${projectId}/test-plans`;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || importing) return;
    // Reveal the first invalid field before asking the browser to focus it.
    const invalid = Array.from(event.currentTarget.elements).find((field): field is HTMLInputElement =>
      field instanceof HTMLInputElement && !field.validity.valid);
    if (invalid) {
      const section = invalid.closest<HTMLElement>('[data-section]')?.dataset.section;
      if (section) flushSync(() => setTab(section));
      const row = invalid.closest('details');
      if (row) row.open = true;
      invalid.focus();
      invalid.reportValidity();
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try { done(await api<PlanRevision>(plan ? `${basePath}/${plan.id}?revision=${plan.revision}` : basePath, plan ? 'PUT' : 'POST', draft)); }
    catch (cause) { setError((cause as Error).message); }
    finally { submitting.current = false; setBusy(false); }
  }
  async function importPlan(file: File) {
    setImporting(true);
    setError('');
    try {
      const imported = await api<Pick<TestPlanDefinition, 'cases' | 'sources'>>(`${basePath}/import-gitlab`, 'POST', JSON.parse(await file.text()));
      setDraft(previous => {
        const sources = new Map(previous.sources.map(entry => [entry.id, entry]));
        const cases = new Map(previous.cases.map(entry => [entry.caseKey, entry]));
        for (const entry of imported.sources) sources.set(entry.id, entry);
        for (const entry of imported.cases) cases.set(entry.caseKey, entry);
        return { ...previous, sources: [...sources.values()], cases: [...cases.values()] };
      });
    } catch (cause) { setError((cause as Error).message); }
    finally { setImporting(false); }
  }
  const sections = [
    { id: 'settings', label: '计划设置', icon: Settings2 },
    { id: 'cases', label: '用例范围', icon: ListChecks, count: draft.cases.length },
    { id: 'sources', label: '需求与缺陷', icon: Target, count: draft.sources.length },
    { id: 'sets', label: '回归集', icon: Layers, count: draft.regressionSets.length },
  ];
  return <form className="plan-editor" noValidate onSubmit={save}>
    <WorkspacePanelHeader title={plan ? '编辑测试计划' : '新建测试计划'} onClose={cancel} busy={busy}
      actions={<>
        {(plan || projectName) && <span className="min-w-0 flex-1 truncate text-muted-foreground" title={plan?.name ?? projectName}>{plan?.name ?? projectName}</span>}
        <Button type="submit" disabled={busy || importing}>{busy ? '保存中…' : importing ? '导入中…' : '保存计划'}</Button>
      </>} />
    <PlanError error={error} />
    <Tabs className="plan-tabs" value={tab} onValueChange={setTab}>
      <TabsList aria-label="测试计划编辑分区">
        {sections.map(({ id, label, icon: Icon, count }) => <TabsTrigger key={id} value={id}>
          <Icon aria-hidden="true" />{label}{count !== undefined && <span className="plan-count">{count}</span>}
        </TabsTrigger>)}
      </TabsList>
      <TabsContent forceMount value="settings" data-section="settings">
        <PlanBlock title="基本信息">
          <div className="plan-basic-fields">
            <Field label="计划名称"><Input required value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></Field>
            <Field label="计划类型"><NativeSelect value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value as TestPlanDefinition['kind'] })}>{Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</NativeSelect></Field>
            <Field label="绑定分支（可选）"><Input maxLength={200} placeholder="例如 feature/sprint-24" value={draft.branch ?? ''} onChange={event => setDraft({ ...draft, branch: event.target.value || undefined, scope: event.target.value ? draft.scope : undefined })} /></Field>
          </div>
          {draft.branch?.trim() && <Field label="默认运行范围"><NativeSelect value={draft.scope ?? 'catalog'} onChange={event => setDraft({ ...draft, scope: event.target.value === 'plan' ? 'plan' : 'catalog' })}>
            <option value="catalog">分支全部用例</option><option value="plan">指定用例与回归集</option>
          </NativeSelect></Field>}
        </PlanBlock>
        <Configurations items={draft.configurations} change={configurations => setDraft({ ...draft, configurations, cases: draft.cases.map(entry => {
          const remaining = entry.configurations?.filter(id => configurations.some(config => config.id === id));
          return { ...entry, configurations: remaining?.length ? remaining : undefined };
        }) })} />
      </TabsContent>
      <TabsContent forceMount value="cases" data-section="cases">
        {draft.branch?.trim() && projectError ? <><PlanError error={projectError} /><Button type="button" variant="secondary" onClick={reloadProject}>重新读取项目配置</Button></>
          : <Cases projectId={projectId} branch={draft.branch?.trim()} configRevision={project?.configRevision} entries={draft.cases} change={cases => setDraft({ ...draft, cases })} configs={draft.configurations} sources={draft.sources} />}
      </TabsContent>
      <TabsContent forceMount value="sources" data-section="sources">
        <Sources items={draft.sources} importPlan={importPlan} importing={importing || busy} change={sources => setDraft({ ...draft, sources, cases: draft.cases.map(entry => ({
          ...entry, criteria: entry.criteria.filter(ref => sources.some(source => source.id === ref.sourceId && source.criteria.some(criterion => criterion.id === ref.criterionId))),
        })) })} />
      </TabsContent>
      <TabsContent forceMount value="sets" data-section="sets">
        <PlanBlock title="选择回归集">
          {draft.branch?.trim() && <p className="text-sm text-muted-foreground">运行范围选为「计划用例与已选回归集」时纳入这些回归集。</p>}
          <PlanError error={setsError} />
          {!sets ? !setsError && <p role="status">正在加载回归集…</p> : sets.length ? sets.map(set => {
            const selected = draft.regressionSets.find(ref => ref.id === set.id);
            const pick = (revision?: number) => setDraft({ ...draft, regressionSets: [...draft.regressionSets.filter(ref => ref.id !== set.id), ...(revision ? [{ id: set.id, revision }] : [])] });
            return <div className="flex flex-wrap items-center gap-2" key={set.id}>
              <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(selected)} onChange={event => pick(event.target.checked ? set.revision : undefined)} />{set.name}{selected && ` · 修订 ${selected.revision}`}</label>
              {selected && selected.revision < set.revision && <Button type="button" variant="ghost" onClick={() => pick(set.revision)}>采用修订 {set.revision}</Button>}
            </div>;
          }) : <p className="text-muted-foreground">项目暂无回归集。</p>}
        </PlanBlock>
      </TabsContent>
    </Tabs>
  </form>;
}

export function RegressionSetEditor({ projectId, set, initialCases, done, cancel }: { projectId: string; set?: RegressionRevision; initialCases?: PlanCase[]; done: () => void; cancel: () => void }) {
  const [name, setName] = useState(set?.name ?? '');
  const [cases, setCases] = useState(set?.cases ?? initialCases ?? []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const base = `/api/projects/${projectId}/regression-sets`;
    try { await api(set ? `${base}/${set.id}?revision=${set.revision}` : base, set ? 'PUT' : 'POST', { name, cases }); done(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <form className="grid gap-3" onSubmit={save}>
    <Field label="回归集名称"><Input required value={name} onChange={event => setName(event.target.value)} /></Field>
    <Cases projectId={projectId} entries={cases} change={setCases} />
    <PlanError error={error} />
    <div className="flex gap-2"><Button type="submit" disabled={busy || !cases.length}>保存回归集</Button><Button type="button" variant="secondary" onClick={cancel}>取消</Button></div>
  </form>;
}
