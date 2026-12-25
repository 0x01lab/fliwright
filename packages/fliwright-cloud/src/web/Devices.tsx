import { Alert } from './components/ui/alert.js';
import React, { useEffect, useState, type FormEvent } from 'react';
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from '@tanstack/react-router';
import type {
  ManagedDevice,
  DeviceBlocker,
  DeviceSettings,
} from '@fliwright/cloud-protocol';
import { api } from './data.js';
import { InvalidationStream, useResource } from './query.js';
import { PageBreadcrumb } from './PageBreadcrumb.js';
import { useAlertOffset } from './WorkspaceAlerts.js';
import { StatusSlot } from './WorkspaceStatus.js';
import { Popover } from '@base-ui/react/popover';
import { WorkspaceSplit } from './WorkspaceSplit.js';
import { ArrowUpRight, CircleCheck, CirclePause, Clock3, Monitor, Play, RotateCcw, Save, Smartphone, TriangleAlert, Wifi, WifiOff } from 'lucide-react';
import { Input } from './components/ui/input.js';
import { Button } from './components/ui/button.js';
import { Badge } from './components/ui/badge.js';
import { Label } from './components/ui/label.js';
import { Checkbox } from './components/ui/checkbox.js';
import { NativeSelect } from './components/ui/native-select.js';
import { TableRow, TableCell } from './components/ui/table.js';
import { ListTable } from './ListTable.js';

const states = {
  online: '在线',
  offline: '离线',
  unauthorized: '未授权',
  shutdown: '未启动',
  unavailable: '不可用',
  unknown: '未知',
};
const reasons: Record<DeviceBlocker, string> = {
  unmanaged: '尚未纳管',
  disabled: '已暂停调度',
  missing: '本次未发现',
  stale: '检测结果已过期',
  'not-online': '设备未在线',
  'worker-paused': '主机已暂停',
  'no-slot': '未配置执行槽位',
  'no-targets': '没有可执行的绑定项目',
  'runtime-missing': '等待执行进程',
  'runtime-mismatch': '执行进程的设备不匹配',
  busy: '正在执行任务',
  quarantined: '槽位已隔离',
};
const filterOptions = {
  platform: ['ios', 'android'],
  kind: ['physical', 'simulator'],
  connection: [...Object.keys(states), 'missing', 'stale'],
  scheduling: [
    'ready',
    'unmanaged',
    'blocked',
    'disabled',
    'busy',
    'quarantined',
  ],
} as const;
const name = (d: ManagedDevice) => d.settings.alias || d.observation.name;
const time = (v: number) => new Date(v).toLocaleString('zh-CN');
type Filters = {
  search?: string;
  platform?: string;
  kind?: string;
  worker?: string;
  connection?: string;
  scheduling?: string;
};
export function deviceFilters(search: Record<string, unknown>): Filters {
  const result: Filters = {};
  for (const key of [
    'search',
    'platform',
    'kind',
    'worker',
    'connection',
    'scheduling',
  ] as const) {
    if (typeof search[key] !== 'string' || !search[key]) continue;
    if (
      key !== 'search' &&
      key !== 'worker' &&
      !(filterOptions[key] as readonly string[]).includes(search[key])
    )
      continue;
    result[key] = search[key].slice(0, 200);
  }
  return result;
}
function Connection({ device }: { device: ManagedDevice }) {
  const state = device.observation.state;
  const current = device.present && !device.stale;
  const online = current && state === 'online';
  const Icon = !current ? Clock3 : online ? Wifi : WifiOff;
  return <span className={`inline-flex items-center gap-1 ${online ? 'text-pass-ink' : current && state === 'offline' ? 'text-muted-foreground' : 'text-warn-ink'}`}>
    <Icon aria-hidden="true" className="size-3.5" />
    {!device.present ? '本次未发现' : device.stale ? `检测过期（上次${states[state]}）` : states[state]}
  </span>;
}

function Readiness({ device, compact = false }: { device: ManagedDevice; compact?: boolean }) {
  if (device.ready) return <Badge variant="secondary" className="bg-pass-bg text-pass-ink"><CircleCheck className="size-3" />可调度</Badge>;
  const primary = device.blockers.find(reason => reason === 'busy' || reason === 'quarantined') ?? device.blockers[0];
  const blockers = compact && primary ? [primary] : device.blockers;
  return <div className="flex flex-wrap gap-1.5">
    {blockers.map(reason => {
      const paused = reason === 'disabled' || reason === 'worker-paused';
      const Icon = reason === 'busy' ? Play : paused ? CirclePause : reason === 'unmanaged' ? Clock3 : TriangleAlert;
      const tone = reason === 'busy' ? 'bg-run-bg text-run-ink' : paused || reason === 'unmanaged' ? 'bg-idle-bg text-idle-ink' : 'bg-warn-bg text-warn-ink';
      return <Badge variant="secondary" key={reason} className={tone}><Icon className="size-3" />{reasons[reason]}</Badge>;
    })}
  </div>;
}

export function Devices({ workerIds = [] }: { workerIds?: string[] }) {
  const alertOffset = useAlertOffset();
  const { data, error } = useResource<ManagedDevice[]>('/api/devices');
  const filters = deviceFilters(useSearch({ strict: false }));
  const navigate = useNavigate();
  // Keep registered hosts selectable even when their last scan returned no devices.
  const workers = [...new Set([...workerIds, ...(data ?? []).map(d => d.workerId)])];
  const workerFilter =
    filters.worker && workers.includes(filters.worker)
      ? filters.worker
      : undefined;
  const filter = (key: keyof Filters, value: string) =>
    void navigate({
      to: '/devices',
      search: { ...filters, [key]: value || undefined },
    });
  const query = filters.search?.trim().toLowerCase();
  const items = (data ?? []).filter((d) => {
    return (
      (!query ||
        [d.settings.alias, d.observation.name, d.nativeId, d.workerId, ...d.settings.tags]
          .join(' ')
          .toLowerCase()
          .includes(query)) &&
      (!filters.platform || filters.platform === d.observation.platform) &&
      (!filters.kind || filters.kind === d.observation.kind) &&
      (!workerFilter || workerFilter === d.workerId) &&
      (!filters.connection ||
        (filters.connection === 'missing'
          ? !d.present
          : filters.connection === 'stale'
            ? d.stale
            : d.present &&
              !d.stale &&
              filters.connection === d.observation.state)) &&
      (!filters.scheduling ||
        (filters.scheduling === 'ready'
          ? d.ready
          : filters.scheduling === 'unmanaged'
            ? !d.settings.managed
            : filters.scheduling === 'blocked'
              ? !d.ready
              : d.blockers.includes(filters.scheduling as DeviceBlocker)))
    );
  });
  const filtered = Boolean(filters.search || filters.platform || filters.kind || workerFilter || filters.connection || filters.scheduling);
  return (
    <section className="inventory-workspace" aria-label="设备管理">
      <InvalidationStream url="/api/device-events" match="/api/devices" />
      <header className="workspace-strip inventory-toolbar device-toolbar">
        <h1>设备管理</h1>
        {data && <div className="flex shrink-0 items-center gap-3 text-muted-foreground tabular-nums" aria-label="设备统计">
          <span>{filtered && `${items.length} / `}{data.length} 台</span>
          <span>可调度 <strong className="text-pass-ink">{items.filter(d => d.ready).length}</strong></span>
          <span>正在执行 <strong className="text-foreground">{items.filter(d => d.slot?.state === 'busy').length}</strong></span>
        </div>}
        <div role="group" aria-label="设备筛选" className="device-filters">
          <NativeSelect
            aria-label="平台"
            value={filters.platform ?? ''}
            onChange={(e) => filter('platform', e.target.value)}
          >
            <option value="">全部平台</option>
            <option value="ios">iOS</option>
            <option value="android">Android</option>
          </NativeSelect>
          <NativeSelect
            aria-label="设备类型"
            value={filters.kind ?? ''}
            onChange={(e) => filter('kind', e.target.value)}
          >
            <option value="">全部类型</option>
            <option value="physical">真机</option>
            <option value="simulator">模拟器</option>
          </NativeSelect>
          <NativeSelect
            aria-label="Worker"
            value={workerFilter ?? ''}
            onChange={(e) => filter('worker', e.target.value)}
          >
            <option value="">全部主机</option>
            {workers.map((w) => (
              <option key={w}>{w}</option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="连接状态"
            value={filters.connection ?? ''}
            onChange={(e) => filter('connection', e.target.value)}
          >
            <option value="">全部连接状态</option>
            {Object.entries(states).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
            <option value="missing">本次未发现</option>
            <option value="stale">检测过期</option>
          </NativeSelect>
          <NativeSelect
            aria-label="调度状态"
            value={filters.scheduling ?? ''}
            onChange={(e) => filter('scheduling', e.target.value)}
          >
            <option value="">全部调度状态</option>
            <option value="ready">可调度</option>
            <option value="unmanaged">尚未纳管</option>
            <option value="disabled">已暂停</option>
            <option value="busy">正在执行</option>
            <option value="quarantined">已隔离</option>
            <option value="blocked">暂不可调度</option>
          </NativeSelect>
          <Button variant="ghost" disabled={!filtered} onClick={() => void navigate({ to: '/devices', search: {} })}>
            <RotateCcw />清除筛选
          </Button>
        </div>
      </header>
      {error && <Alert variant="destructive" className="rounded-none" data-ui="error">{error}</Alert>}
      <div className="device-list min-h-0 flex-1">
        <ListTable
          label="设备列表"
          className="workspace-table asset-list-table min-w-[840px]"
          loading={!data && !error}
          loadingLabel="正在加载设备…"
          columns={[
            { header: '设备', className: 'w-1/4' },
            { header: '平台 / 类型' },
            { header: '主机' },
            { header: '连接' },
            { header: '调度 / 执行' },
            { header: '可执行项目' },
          ]}
          items={items}
          renderRow={(d) => (
            <TableRow key={d.id}>
              <TableCell className="max-w-64 wrap-anywhere">
                <Link
                  className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
                  to="/devices/$id"
                  params={{ id: d.id }}
                  search={{ ...filters, worker: workerFilter }}
                >
                  {d.observation.kind === 'physical' ? <Smartphone className="size-3.5 shrink-0" /> : <Monitor className="size-3.5 shrink-0" />}
                  {name(d)}
                </Link>
                <small className="font-mono">{d.nativeId}</small>
                {d.settings.tags.length > 0 && (
                  <small>{d.settings.tags.join(' · ')}</small>
                )}
              </TableCell>
              <TableCell>
                {d.observation.platform === 'ios' ? 'iOS' : 'Android'}{' '}
                {d.observation.osVersion}
                <small className="block">
                  {d.observation.kind === 'physical' ? '真机' : '模拟器'}
                </small>
              </TableCell>
              <TableCell className="max-w-52 wrap-anywhere">
                {d.workerId}
                <small className="block">
                  {d.settings.slotId || '未配置槽位'}
                </small>
              </TableCell>
              <TableCell>
                <Connection device={d} />
                <small className="block">{time(d.lastSeenAt)}</small>
              </TableCell>
              <TableCell>
                <Readiness device={d} compact />
              </TableCell>
              <TableCell className="max-w-60 wrap-anywhere">{d.slot?.targets.join(', ') || '—'}</TableCell>
            </TableRow>
          )}
          empty={!data ? null : (
            <p className="workspace-empty" data-ui="empty">
              {data.length ? '没有符合筛选条件的设备。' : '尚未收到设备检测结果。请在已登记主机上启动设备检测或 Worker。'}
            </p>
          )}
        />
      </div>
      <StatusSlot side="left"><span className="device-refresh">设备变化自动刷新</span></StatusSlot>
      <StatusSlot side="right">
        <Popover.Root>
          <Popover.Trigger>刷新规则</Popover.Trigger>
          <Popover.Portal><Popover.Positioner side="top" align="end" sideOffset={alertOffset} className="z-40">
            <Popover.Popup className="max-w-64 rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md">
              设备变化自动刷新，每 30 秒校准一次。90 秒未更新后停止分配新任务。
            </Popover.Popup>
          </Popover.Positioner></Popover.Portal>
        </Popover.Root>
      </StatusSlot>
    </section>
  );
}

export function DeviceDetail() {
  const { id } = useParams({ strict: false }) as { id: string };
  const { data, error, update } = useResource<ManagedDevice>(
    `/api/devices/${encodeURIComponent(id)}`,
  );
  const { data: me } = useResource<{ role: string }>('/api/me');
  const { data: targets } =
    useResource<Array<{ id: string; name: string }>>('/api/projects');
  const filters = deviceFilters(useSearch({ strict: false }));
  const title = data ? name(data) : id;
  return <div className="inventory-workspace">
    <InvalidationStream url="/api/device-events" match="/api/devices" />
    <WorkspaceSplit stackOnMobile primaryClassName="flex flex-col gap-0 overflow-hidden bg-card p-0 max-sm:p-0"
      secondaryLabel="管理配置" secondary={data && <DeviceSettingsForm key={data.id} device={data}
        editable={me?.role === 'operator' || me?.role === 'admin'} targets={targets ?? []} onSaved={update} />}>
      <header className="workspace-strip inventory-toolbar">
        <h1 className="sr-only">{title}</h1>
        <PageBreadcrumb parents={[{ label: '设备管理', destination: { to: '/devices', search: filters } }]} current={<span title={title}>{title}</span>} />
      </header>
      <div className="min-h-0 overflow-y-auto wrap-anywhere">
        {error && <Alert variant="destructive" className="rounded-none" data-ui="error">{error}</Alert>}
        {!data && !error && <p className="workspace-empty" role="status">正在加载设备…</p>}
        {data && <DeviceStatus device={data} />}
      </div>
    </WorkspaceSplit>
  </div>;
}

function DeviceStatus({ device }: { device: ManagedDevice }) {
  const { observation, settings, slot } = device;
  const slotStates = { idle: '空闲', busy: '执行中', quarantined: '已隔离' };
  return <>
    <section className="grid gap-3 border-b p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2>设备与执行状态</h2><Readiness device={device} />
      </div>
      <dl className="device-facts">
        {name(device) !== observation.name && <><dt>设备名称</dt><dd>{observation.name}</dd></>}
        <dt>设备标识</dt><dd className="font-mono">{device.nativeId}</dd>
        <dt>平台 / 类型</dt><dd>{observation.platform === 'ios' ? 'iOS' : 'Android'} {observation.osVersion} · {observation.kind === 'physical' ? '真机' : '模拟器'}</dd>
        {observation.model && <><dt>型号</dt><dd>{observation.model}</dd></>}
        <dt>连接状态</dt><dd><Connection device={device} /></dd>
        <dt>最近发现</dt><dd>{time(device.lastSeenAt)}</dd>
        <dt>Worker 主机</dt><dd><Link to="/workers" search={{ q: device.workerId }} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
          {device.workerId}<ArrowUpRight className="size-3.5 shrink-0" />
        </Link></dd>
        <dt>执行进程最近联系</dt><dd>{device.runtimeSeenAt === undefined ? '尚未部署或连接' : time(device.runtimeSeenAt)}</dd>
        <dt>执行槽位</dt><dd>{slot?.id ?? settings.slotId ?? '纳管后自动分配'}{slot && ` · ${slotStates[slot.state]}`}</dd>
        {slot?.attemptId && <><dt>当前执行</dt><dd className="font-mono">{slot.attemptId}</dd></>}
      </dl>
      {observation.detail && <p className="text-muted-foreground">{observation.detail}</p>}
    </section>
    <section className="grid gap-2 p-3">
      <h2>执行环境</h2>
      <p>项目绑定 Worker 后，已纳管且启用的设备会自动同步执行环境，创建槽位和独立运行目录。</p>
      <p className="text-muted-foreground">iOS 模拟器自动启动，测试前后重启并保留数据。其他设备使用主机的重置策略。</p>
      {device.blockers.includes('runtime-missing') && <p>请确认主机运行了 <code>run</code>。<code>discover</code> 仅用于发现设备。</p>}
      {slot?.state === 'quarantined' && <p>可在 Worker 主机详情中恢复隔离的槽位。</p>}
    </section>
  </>;
}

const checkboxRowClassName = 'flex min-h-6 items-center gap-2 py-1 leading-4 pointer-coarse:min-h-9';

function DeviceSettingsForm({
  device,
  editable,
  targets,
  onSaved,
}: {
  device: ManagedDevice;
  editable: boolean;
  targets: Array<{ id: string; name: string }>;
  onSaved: (device: ManagedDevice) => void;
}) {
  const [settings, setSettings] = useState<DeviceSettings>(device.settings);
  const [tags, setTags] = useState(device.settings.tags.join(', '));
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) {
      setSettings(device.settings);
      setTags(device.settings.tags.join(', '));
    }
  }, [device.settings, dirty]);
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [saving, setSaving] = useState(false);
  const set = <K extends keyof DeviceSettings>(
    key: K,
    value: DeviceSettings[K],
  ) => {
    setDirty(true);
    setSettings((s) => ({ ...s, [key]: value }));
    setNotice('');
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!editable || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const saved = await api<ManagedDevice>(
        `/api/devices/${device.id}`,
        'PUT',
        {
          ...settings,
          slotId: settings.managed ? settings.slotId || null : null,
          tags: [
            ...new Set(
              tags
                .split(',')
                .map((tag) => tag.trim())
                .filter(Boolean),
            ),
          ],
        },
      );
      setDirty(false);
      setSettings(saved.settings);
      setTags(saved.settings.tags.join(', '));
      onSaved(saved);
      setNotice('配置已保存');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form data-device-settings onSubmit={save} className="flex min-h-0 flex-1 flex-col bg-card max-md:border-t">
      <header className="workspace-strip inventory-toolbar">
        <h2>管理配置</h2>
        {notice && <span className="text-pass-ink" role="status">{notice}</span>}
        {editable && <Button className="ml-auto" type="submit" disabled={saving}><Save />{saving ? '正在保存…' : '保存配置'}</Button>}
      </header>
      {error && <Alert variant="destructive" className="rounded-none" data-ui="error">{error}</Alert>}
      <div className="min-h-0 overflow-y-auto p-3">
        {!editable && <p className="mb-3 text-muted-foreground">仅操作员和管理员可修改。</p>}
        <fieldset disabled={!editable || saving} className="grid min-w-0 content-start gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="device-alias">设备别名</Label>
            <Input
              id="device-alias"
              maxLength={100}
              value={settings.alias}
              onChange={(e) => set('alias', e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="device-tags">标签（逗号分隔）</Label>
            <Input
              id="device-tags"
              value={tags}
              onChange={(e) => {
                setDirty(true);
                setTags(e.target.value);
                setNotice('');
              }}
            />
          </div>
          <div className="flex flex-wrap gap-x-5">
            <Label className={checkboxRowClassName}>
              <Checkbox
                id="device-managed"
                checked={settings.managed}
                onCheckedChange={(value) => {
                  setDirty(true);
                  setNotice('');
                  setSettings(current => ({ ...current, managed: value === true,
                    enabled: value === true && !current.managed ? true : current.enabled }));
                }}
              />
              纳入平台管理
            </Label>
            <Label className={checkboxRowClassName}>
              <Checkbox
                id="device-enabled"
                checked={settings.enabled}
                onCheckedChange={(value) => set('enabled', value === true)}
              />
              允许分配新任务
            </Label>
          </div>
          <small>暂停不会中断正在执行的任务。占用或隔离中的槽位不能重新绑定或修改项目范围。</small>
          <details>
            <summary>执行槽位设置</summary>
            <div className="grid gap-2">
              <Label htmlFor="device-slot">执行槽位 ID（留空自动分配）</Label>
              <Input
                id="device-slot"
                placeholder="留空自动分配"
                pattern="[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}"
                value={settings.slotId ?? ''}
                onChange={(e) => set('slotId', e.target.value || null)}
              />
            </div>
          </details>
          <fieldset className="min-w-0 border-t pt-1">
            <legend className="float-left w-full pt-2 font-medium">设备项目限制</legend>
            <p className="mb-2 text-muted-foreground">留空使用 Worker 的全部绑定项目</p>
            <div className="grid gap-1">
              {targets.map((target) => (
                <Label key={target.id} className={checkboxRowClassName}>
                  <Checkbox
                    aria-label={`允许应用 ${target.name}`}
                    checked={settings.targets.includes(target.id)}
                    onCheckedChange={(checked) => {
                      set('targets', checked === true ? [...settings.targets, target.id] : settings.targets.filter(id => id !== target.id));
                    }}
                  />
                  <span className="min-w-0 wrap-anywhere">{target.name}</span>
                </Label>
              ))}
              {settings.targets
                .filter((id) => !targets.some((t) => t.id === id))
                .map((id) => (
                  <Label key={id} className={checkboxRowClassName}>
                    <Checkbox
                      aria-label={`移除失效应用 ${id}`}
                      checked
                      onCheckedChange={() =>
                        set(
                          'targets',
                          settings.targets.filter((t) => t !== id),
                        )
                      }
                    />
                    <span className="min-w-0 wrap-anywhere">{id}（应用已移除）</span>
                  </Label>
                ))}
            </div>
          </fieldset>
        </fieldset>
      </div>
    </form>
  );
}
