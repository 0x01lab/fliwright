import React from 'react';
import { Check, CircleHelp, Clock3, X } from 'lucide-react';
import { Badge } from './components/ui/badge.js';

const statusNames: Record<string, string> = {
  ready: '扫描完成', queued: '排队中', running: '运行中', failed: '失败', cancelled: '已取消',
  passed: '通过', unknown: '待定', skipped: '已跳过', interrupted: '已中断', completed: '已完成',
  assigned: '已分配', preparing: '准备中', finalizing: '收集报告', cancel_requested: '取消中',
  superseded: '已被替代', infrastructure_failed: '执行异常',
};
export function StatusBadge({ value }: { value: string }) {
  const good = value === 'passed' || value === 'ready';
  const bad = value === 'failed' || value === 'infrastructure_failed';
  const active = ['queued', 'running', 'preparing', 'assigned', 'finalizing', 'cancel_requested'].includes(value);
  const Symbol = good ? Check : bad ? X : active ? Clock3 : CircleHelp;
  return <Badge variant="secondary" className={good ? 'bg-pass-bg text-pass-ink' : bad ? 'bg-fail-bg text-fail-ink' : ''}><Symbol className="size-3" />{statusNames[value] ?? value}</Badge>;
}
