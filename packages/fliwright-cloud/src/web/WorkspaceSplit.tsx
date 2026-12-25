import React, { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './components/ui/button.js';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './components/ui/resizable.js';
import { cn } from './lib/utils.js';

export function WorkspaceSplit({ children, secondary, secondaryLabel = '副视图', primaryClassName, secondaryPanelProps, stackOnMobile = false }: {
  children: ReactNode;
  secondary?: ReactNode;
  secondaryLabel?: string;
  primaryClassName?: string;
  stackOnMobile?: boolean;
  secondaryPanelProps?: Pick<ComponentProps<typeof ResizablePanel>, 'defaultSize' | 'minSize' | 'maxSize'>;
}) {
  const { defaultSize = 48, minSize = 32, maxSize } = secondaryPanelProps ?? {};
  return <ResizablePanelGroup direction="horizontal" className={cn('min-h-0 flex-1', stackOnMobile && 'max-md:flex-col! max-md:overflow-y-auto!')}>
    <ResizablePanel order={1} defaultSize={secondary ? 100 - defaultSize : 100} minSize={34}
      className={stackOnMobile ? 'max-md:flex-none! max-md:overflow-visible!' : secondary ? 'max-md:hidden' : undefined}>
      <div className={cn('@container grid h-full min-w-0 content-start gap-3 overflow-auto overscroll-contain p-4 max-sm:p-3', primaryClassName)}>
        {children}
      </div>
    </ResizablePanel>
    {secondary && <ResizableHandle aria-label="调整左右栏宽度" className="cursor-col-resize max-md:hidden" />}
    {secondary && <ResizablePanel order={2} defaultSize={defaultSize} minSize={minSize} maxSize={maxSize}
      tagName="section" aria-label={secondaryLabel} className={cn('bg-card/40', stackOnMobile ? 'max-md:flex-none! max-md:overflow-visible!' : 'max-md:flex-1!')}>
      <div className="@container flex h-full min-w-0 flex-col">{secondary}</div>
    </ResizablePanel>}
  </ResizablePanelGroup>;
}

export function WorkspacePanelHeader({ title, description, actions, onClose, closeLabel = '关闭副视图', busy = false }: {
  title: string;
  description?: string;
  actions?: ReactNode;
  onClose: () => void;
  closeLabel?: string;
  busy?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  return <header className="workspace-panel-header flex shrink-0 items-center gap-2 border-b bg-card px-4 py-2">
    <div className="min-w-0 flex-1 wrap-anywhere">
      <h2 ref={heading} title={title} tabIndex={-1} className="text-sm font-semibold outline-none">{title}</h2>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
    {actions}
    <Button type="button" variant="ghost" size="icon" title={closeLabel} aria-label={closeLabel} disabled={busy} onClick={onClose}>
      <X aria-hidden="true" />
    </Button>
  </header>;
}
