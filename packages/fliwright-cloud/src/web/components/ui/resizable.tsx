// Adapted from shadcn/ui (radix-mira); owned locally for the cloud console.
'use client';

import type { ComponentProps } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';

import { cn } from '../../lib/utils.js';

function ResizablePanelGroup({
  className,
  ...props
}: ComponentProps<typeof PanelGroup>) {
  return (
    <PanelGroup
      data-slot="resizable-panel-group"
      className={cn(
        'flex h-full w-full data-[panel-group-direction=vertical]:flex-col',
        className,
      )}
      {...props}
    />
  );
}

const ResizablePanel = Panel;

function ResizableHandle({
  className,
  ...props
}: ComponentProps<typeof PanelResizeHandle>) {
  return (
    <PanelResizeHandle
      data-slot="resizable-handle"
      className={cn(
        'relative w-px shrink-0 bg-border data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full',
        'data-[resize-handle-state=hover]:bg-primary data-[resize-handle-state=drag]:bg-primary',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30',
        className,
      )}
      {...props}
    />
  );
}

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };
