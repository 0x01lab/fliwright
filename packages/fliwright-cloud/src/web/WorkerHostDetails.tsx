import React, { useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, CircleCheck, CirclePause, Clock3, Play, TriangleAlert } from 'lucide-react';
import type { ExecutionSlot, Project } from '@fliwright/cloud-protocol';
import type { SlotRecoveryStatus, WorkerStatusResponse } from '../catalog-scan-status.js';
import { Badge } from './components/ui/badge.js';
import { Button } from './components/ui/button.js';
import { CloudDialog, DialogFooter } from './components/ui/dialog.js';
import { api } from './data.js';
import { WorkerProcessCharts, WorkerStatusChart, workerChartColors } from './WorkerHostCharts.js';
import { serviceStatusLabels, WorkerCatalogWorkspaceNotice, WorkerDiagnosticsPanel } from './WorkerDiagnostics.js';

const componentNames: Record<string, string> = { inventory: '设备发现', catalog: '测试用例扫描', executor: '测试执行器' };
const componentStates = { running: '运行中', failed: '异常', stopped: '已停止' };
const slotStates = { idle: '空闲', busy: '执行中', quarantined: '已隔离' };
const componentColors = { running: workerChartColors.healthy, failed: workerChartColors.failed, stopped: workerChartColors.neutral };
const slotColors = { idle: workerChartColors.neutral, busy: workerChartColors.active, quarantined: workerChartColors.warning };

function countStates<T extends string>(entries: readonly T[], labels: Record<T, string>, colors: Record<T, string>) {
  return (Object.keys(labels) as T[]).map(state => ({
    label: labels[state], count: entries.filter(entry => entry === state).length, color: colors[state],
  }));
}
const recoveryFailures = {
  local_recovery_failed: '主机清理或设备重置失败。请展开服务诊断与日志查看原因。',
  worker_disconnected: '恢复期间 Worker 断开连接。请在主机重新连接后重试。',
  timed_out: '等待 Worker 确认恢复超时。请查看服务诊断与日志。',
  slot_changed: '恢复期间槽位状态发生变化。请查看最新状态。',
};

function timestamp(value: string | number) {
  return new Date(value).toLocaleString('zh-CN');
}

function runTime(milliseconds: number) {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return `${Math.floor(milliseconds / 1000)} 秒`;
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-2">
    <dt className="text-muted-foreground">{label}</dt><dd className="m-0 wrap-anywhere">{children}</dd>
  </div>;
}

function SlotRecoveryAction({ slot, disabled, onRequested }: {
  slot: ExecutionSlot;
  disabled: boolean;
  onRequested: (status: SlotRecoveryStatus) => void;
}) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  async function recover() {
    setSubmitting(true);
    setError('');
    try {
      const worker = encodeURIComponent(slot.workerId);
      const id = encodeURIComponent(slot.id);
      const status = await api<SlotRecoveryStatus>(`/api/workers/${worker}/slots/${id}/recover`, 'POST', { generation: slot.generation });
      onRequested(status);
      setOpen(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : '提交恢复请求失败');
    } finally {
      setSubmitting(false);
    }
  }
  return <>
    <Button size="sm" variant="secondary" disabled={disabled} onClick={() => { setError(''); setOpen(true); }}>恢复槽位</Button>
    {open && <CloudDialog title={`恢复槽位 ${slot.id}`} description="Worker 会检查并清理旧执行进程，然后按主机配置重置设备。恢复成功后，槽位可以继续接收任务。" busy={submitting} onClose={() => setOpen(false)}>
      <div className="grid gap-3 p-4">
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="secondary" disabled={submitting} onClick={() => setOpen(false)}>取消</Button>
          <Button disabled={disabled || submitting} onClick={() => void recover()}>{submitting ? '正在提交…' : '确认恢复'}</Button>
        </DialogFooter>
      </div>
    </CloudDialog>}
  </>;
}

export function WorkerHostDetails({ worker, canOperate, projects, onRecoveryRequested }: {
  worker: WorkerStatusResponse;
  canOperate: boolean;
  projects?: Project[];
  onRecoveryRequested: (status: SlotRecoveryStatus) => void;
}) {
  const { id, inventory, slots, service, catalogScannerConnected, projectIds, activeCatalogScan } = worker;
  const projectName = (projectId: string) => projects?.find(project => project.id === projectId)?.name ?? projectId;
  const process = service?.process;
  const components = Object.entries(process?.components ?? {});
  const onlineDevices = inventory?.devices.filter(device => device.state === 'online').length ?? 0;
  const recovering = Object.values(worker.slotRecoveries ?? {}).some(status => status.state === 'running');
  const deviceSegments = inventory && [
    { label: '在线', count: onlineDevices, color: workerChartColors.healthy },
    { label: '未在线', count: inventory.devices.length - onlineDevices, color: workerChartColors.neutral },
  ];
  const componentSegments = countStates(components.map(([, state]) => state), componentStates, componentColors);
  const slotSegments = countStates(slots.map(slot => slot.state), slotStates, slotColors);

  return <div className="grid min-w-0 divide-y [&>*]:min-w-0 [&>*]:p-3">
    <section aria-label="服务运行状态" className="grid gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">服务运行状态</h3>
        {service && <Badge variant="secondary"
          className={service.status === 'healthy' ? 'bg-pass-bg text-pass-ink' : 'bg-warn-bg text-warn-ink'}>
          {service.status === 'healthy' ? <CircleCheck className="size-3" /> : <TriangleAlert className="size-3" />}{serviceStatusLabels[service.status]}</Badge>}
      </header>
      {service ? <>
        {service.status === 'unreachable' && <p className="text-warn-ink">超过 35 秒未收到服务诊断心跳。</p>}
        <div className="grid min-w-0 gap-2 @2xl:grid-cols-2">
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <div className="grid min-w-0 content-start gap-1.5 rounded-md bg-muted/45 p-2.5">
              <span className="text-muted-foreground">活跃服务实例</span>
              <strong className="text-base font-semibold tabular-nums">{service.activeSessions}</strong>
              {service.activeSessions > 1 && <span className="text-warn-ink">检测到多个实例</span>}
            </div>
            {process && <div className="grid min-w-0 content-start gap-1.5 rounded-md bg-muted/45 p-2.5">
              <span className="text-muted-foreground">运行时长</span>
              <strong className="text-base font-semibold tabular-nums">{runTime(process.uptimeMs)}</strong>
            </div>}
          </div>
          {process && <WorkerProcessCharts key={service.sessionId} service={{ ...service, process }} />}
        </div>
        {process && <div className="grid gap-2 border-t pt-3">
          <WorkerStatusChart title="服务组件" segments={componentSegments} empty="尚未登记服务组件" />
          {components.length > 0 && <ul aria-label="服务组件明细" className="flex min-w-0 flex-wrap gap-1.5">
            {components.map(([name, state]) => <li key={name} className="min-w-0"><Badge variant={state === 'failed' ? 'destructive' : 'secondary'} className="h-auto max-w-full whitespace-normal wrap-anywhere">
              {state === 'running' ? <Play className="size-3" /> : state === 'failed' ? <TriangleAlert className="size-3" /> : <CirclePause className="size-3" />}
              {Object.hasOwn(componentNames, name) ? componentNames[name] : name} · {componentStates[state]}</Badge></li>)}
          </ul>}
        </div>}
        <dl className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-muted-foreground [&>div]:flex [&>div]:flex-wrap [&>div]:gap-x-1">
          <div><dt>最近服务上报</dt><dd>{timestamp(service.receivedAt)}</dd></div>
          {process && <>
            <div><dt>启动时间</dt><dd>{timestamp(process.startedAt)}</dd></div>
            <div><dt className="sr-only">进程及 Node.js 版本</dt><dd>PID {process.pid} · {process.nodeVersion}</dd></div>
          </>}
        </dl>
      </> : <p className="text-muted-foreground">尚未收到服务诊断上报</p>}
    </section>
    <section aria-label="设备与槽位" className="grid gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">设备与槽位</h3>
        {inventory && <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          {inventory.stale && <Badge variant="secondary" className="bg-warn-bg text-warn-ink"><Clock3 className="size-3" />检测已过期</Badge>}
          <span>最近设备上报 {timestamp(inventory.receivedAt)}</span>
        </div>}
      </header>
      <div className="grid gap-2 @lg:grid-cols-2 [&>figure]:rounded-md [&>figure]:bg-muted/45 [&>figure]:p-2.5">
        <WorkerStatusChart title="设备在线分布" segments={deviceSegments} empty={inventory ? '本次上报无设备' : '尚未收到设备检测结果'} />
        <WorkerStatusChart title="执行槽位分布" segments={slotSegments} empty="尚无执行槽位" />
      </div>
      {inventory && inventory.diagnostics.length > 0 && <details className="space-y-1">
        <summary className="cursor-pointer text-muted-foreground">设备检测诊断（{inventory.diagnostics.length}）</summary>
        <ul className="space-y-1">{inventory.diagnostics.map((diagnostic, index) => <li key={index} className="wrap-anywhere">{diagnostic.source} · {diagnostic.message}</li>)}</ul>
      </details>}
      {slots.length > 0 && <ul aria-label="执行槽位" className="space-y-1.5">
        {slots.map(slot => {
          const recovery = worker.slotRecoveries?.[slot.id];
          return <li key={slot.id} className="space-y-1 rounded-md bg-muted/50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="wrap-anywhere">{slot.id}</strong>
              <Badge variant={slot.state === 'quarantined' ? 'destructive' : 'secondary'}>
                {slot.state === 'quarantined' ? <TriangleAlert className="size-3" /> : slot.state === 'busy' ? <Play className="size-3" /> : <CircleCheck className="size-3" />}{slotStates[slot.state]}</Badge>
              {canOperate && slot.state === 'quarantined' && <SlotRecoveryAction slot={slot} disabled={!worker.slotRecoveryConnected || recovering} onRequested={onRecoveryRequested} />}
            </div>
            <p className="wrap-anywhere text-muted-foreground" title={slot.deviceId}>{inventory?.devices.find(device => device.id === slot.deviceId)?.name ?? slot.deviceId}{slot.targets.length ? ` · ${slot.targets.map(projectName).join('、')}` : ''} · 代次 {slot.generation}</p>
            {slot.attemptId && <p className="wrap-anywhere text-muted-foreground">当前执行 <code>{slot.attemptId}</code></p>}
            {recovery?.state === 'running' && <p role="status">正在恢复…</p>}
            {recovery?.state === 'succeeded' && <p role="status">槽位已恢复。</p>}
            {recovery?.state === 'failed' && <p role="alert" className="text-destructive">恢复失败。{recoveryFailures[recovery.reason]}</p>}
          </li>;
        })}
      </ul>}
      {canOperate && !worker.slotRecoveryConnected && slots.some(slot => slot.state === 'quarantined') && <p>网页恢复需要一个在线且支持恢复功能的 Worker 实例。</p>}
    </section>
    <section aria-label="扫描服务" className="space-y-2 [&_dl]:space-y-1.5">
      <h3 className="font-semibold">项目与扫描</h3>
      <dl>
        <Fact label="连接状态">{catalogScannerConnected === undefined ? '暂无数据' : catalogScannerConnected ? '已连接' : '未连接'}</Fact>
        <Fact label="绑定项目">{projectIds?.map(projectName).join('、') || (projectIds ? '尚未绑定项目' : '暂无数据')}</Fact>
        <Fact label="当前扫描">{activeCatalogScan ? <Link to="/projects/$projectId/scans" params={{ projectId: activeCatalogScan.projectId }} className="inline-flex max-w-full flex-wrap items-center gap-1 text-primary hover:underline">
          {projectName(activeCatalogScan.projectId)} · {activeCatalogScan.branch ?? <code title={activeCatalogScan.commit}>{activeCatalogScan.commit.slice(0, 12)}</code>}<ArrowUpRight className="size-3 shrink-0" />
        </Link> : catalogScannerConnected === undefined ? '暂无数据' : '暂无运行中的扫描'}</Fact>
        {activeCatalogScan && <Fact label="最近扫描心跳">{timestamp(activeCatalogScan.updatedAt)}</Fact>}
      </dl>
      <WorkerCatalogWorkspaceNotice workspace={service?.catalogWorkspace} />
    </section>
    {canOperate && <WorkerDiagnosticsPanel workerId={id} />}
  </div>;
}
