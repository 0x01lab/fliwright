import React, { useState } from 'react';
import type { WebMcpConfirmation, WebMcpSubmission } from '../webmcp-contracts.js';
import { Alert } from './components/ui/alert.js';
import { Button } from './components/ui/button.js';
import { Card } from './components/ui/card.js';
import { api } from './data.js';
import { useResource } from './query.js';

export function WebMcpConfirmationPage({ draftId }: { draftId: string }) {
  const path = `/api/webmcp/drafts/${encodeURIComponent(draftId)}`;
  const { data: draft, error } = useResource<WebMcpConfirmation>(path);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<WebMcpSubmission>();
  const [submitError, setSubmitError] = useState('');
  const receipt = result ?? draft?.result;

  async function submit() {
    setSubmitting(true);
    setSubmitError('');
    try { setResult(await api<WebMcpSubmission>(path, 'POST')); }
    catch (error) { setSubmitError(error instanceof Error ? error.message : '提交失败'); }
    finally { setSubmitting(false); }
  }

  return <Card className="mx-auto grid w-full max-w-2xl gap-4 p-5" aria-labelledby="webmcp-confirmation-title">
    <h1 id="webmcp-confirmation-title" className="text-lg font-semibold">确认测试运行</h1>
    {(error || submitError) && <Alert variant="destructive" role="alert">{error || submitError}</Alert>}
    {!draft && !error && <p role="status" className="text-sm text-muted-foreground">正在加载运行详情…</p>}
    {draft && <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm [&_dt]:text-muted-foreground [&_dd]:break-words">
        <dt>项目</dt><dd>{draft.projectName}</dd>
        {draft.kind === 'test-run' ? <>
          <dt>Commit</dt><dd className="break-all font-mono">{draft.commit}</dd>
          <dt>测试套件</dt><dd>{draft.suite}</dd>
          {draft.caseTitle && <><dt>用例</dt><dd>{draft.caseTitle}</dd></>}
          <dt>场景</dt><dd>{draft.scenario ?? '直接运行'}</dd>
        </> : <>
          <dt>测试计划</dt><dd>{draft.planName}</dd>
          <dt>测试周期</dt><dd>{draft.cycleName}</dd>
          <dt>检查项</dt><dd>{draft.checks.length} 项</dd>
        </>}
      </dl>
      {draft.kind === 'cycle-run' && <ul className="max-h-80 divide-y overflow-y-auto rounded-md bg-muted/30 text-sm">
        {draft.checks.map(check => <li key={check.checkId} className="grid gap-1 px-3 py-2">
          <span>{check.title}</span>
          <span className="text-muted-foreground">{check.platform === 'ios' ? 'iOS' : 'Android'} · {check.build} · {check.scenario ?? '直接运行'}</span>
          <code className="break-all text-xs text-muted-foreground">{check.commit}</code>
        </li>)}
      </ul>}
      {receipt ? <div className="flex flex-wrap items-center gap-3" role="status">
        <span>已加入测试队列</span>
        <Button asChild variant="outline"><a href={receipt.url}>{'requests' in receipt ? '查看测试周期' : '查看运行详情'}</a></Button>
      </div> : <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-muted-foreground">{new Date(draft.expiresAt).toLocaleTimeString()} 前有效</span>
        <Button type="button" disabled={submitting} onClick={() => void submit()}>{submitting ? '正在提交…' : '确认提交'}</Button>
      </div>}
    </>}
  </Card>;
}
