import React, { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Alert } from './components/ui/alert.js';
import { Button } from './components/ui/button.js';
import { Toaster } from './components/ui/sonner.js';
import { Icon } from './ui.js';

const AlertHeight = createContext(0);

export function useAlertOffset() {
  const height = useContext(AlertHeight);
  return height ? height + 20 : 6;
}

const WorkspaceAlertTarget = createContext<HTMLDivElement | null>(null);

export function WorkspaceAlerts({ children, workerWarning, theme, statusHeight }: {
  statusHeight: number;
  children: ReactNode;
  workerWarning: ReactNode;
  theme: 'light' | 'dark';
}) {
  const alertGroup = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => {
    const element = alertGroup.current;
    if (!element) return;
    const measure = () => setHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const bottom = statusHeight ? statusHeight + 12 : 16;
  return <WorkspaceAlertTarget.Provider value={target}>
    <AlertHeight.Provider value={height}>{children}</AlertHeight.Provider>
    {createPortal(<>
      <Toaster theme={theme} bottomOffset={bottom + (height ? 8 + height : 0)} />
      <div ref={alertGroup} style={{ bottom }} className="pointer-events-none fixed right-4 z-30 flex max-w-[calc(100%-2rem)] flex-col items-end gap-2" data-ui="workspace-alerts">
        <div ref={setTarget} className="contents" />
        {workerWarning}
      </div>
    </>, document.body)}
  </WorkspaceAlertTarget.Provider>;
}

export function WorkspaceAlertPortal({ children }: { children: ReactNode }) {
  const target = useContext(WorkspaceAlertTarget);
  return target && createPortal(children, target);
}

export function WorkspaceWarning({ name, children, action }: {
  name: string;
  children: ReactNode;
  action: ReactNode;
}) {
  return <Alert className="pointer-events-auto max-w-full bg-warn-bg text-warn-ink shadow-md" data-ui={name}>
    <Icon name="alert" />
    <span className="font-medium">{children}</span>
    <Button asChild size="sm" className="ml-auto pointer-coarse:min-h-9">{action}</Button>
  </Alert>;
}
