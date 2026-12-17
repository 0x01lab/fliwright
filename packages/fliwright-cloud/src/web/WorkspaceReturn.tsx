import React from 'react';
import { useLocation, useRouter } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { Button } from './components/ui/button.js';

declare module '@tanstack/react-router' {
  interface HistoryState {
    workspaceReturn?: string;
  }
}

export function useWorkspaceReturn() {
  const href = useLocation({ select: location => location.href });
  return { workspaceReturn: href };
}

export function WorkspaceReturn() {
  const href = useLocation({ select: location => location.state.workspaceReturn });
  const router = useRouter();
  if (!href || !href.startsWith('/') || href.startsWith('//') || href.includes('\\')) return null;
  return <Button type="button" variant="ghost" size="sm" onClick={() => router.history.push(href)}><ArrowLeft />返回列表</Button>;
}
