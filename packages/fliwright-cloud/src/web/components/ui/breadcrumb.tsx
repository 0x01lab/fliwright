// Adapted from shadcn/ui (base-mira); owned locally for the cloud console.
import type { ComponentProps } from 'react';
import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { ChevronRight } from 'lucide-react';
import { cn } from '../../lib/utils.js';

export function Breadcrumb({ className, ...props }: ComponentProps<'nav'>) {
  return <nav aria-label="breadcrumb" data-slot="breadcrumb" className={cn('min-w-0', className)} {...props} />;
}

export function BreadcrumbList({ className, ...props }: ComponentProps<'ol'>) {
  return <ol
    data-slot="breadcrumb-list"
    className={cn('flex flex-wrap items-center gap-1.5 text-xs/relaxed wrap-anywhere text-muted-foreground', className)}
    {...props}
  />;
}

export function BreadcrumbItem({ className, ...props }: ComponentProps<'li'>) {
  return <li
    data-slot="breadcrumb-item"
    className={cn('inline-flex min-w-0 max-w-full items-center gap-1', className)}
    {...props}
  />;
}

export function BreadcrumbLink({ className, render, ...props }: useRender.ComponentProps<'a'>) {
  return useRender({
    defaultTagName: 'a',
    props: mergeProps<'a'>({
      className: cn('rounded-sm transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring', className),
    }, props),
    render,
    state: { slot: 'breadcrumb-link' },
  });
}

export function BreadcrumbPage({ className, ...props }: ComponentProps<'span'>) {
  return <span
    data-slot="breadcrumb-page"
    role="link"
    aria-disabled="true"
    aria-current="page"
    className={cn('font-normal text-foreground', className)}
    {...props}
  />;
}

export function BreadcrumbSeparator({ children, className, ...props }: ComponentProps<'li'>) {
  return <li
    data-slot="breadcrumb-separator"
    role="presentation"
    aria-hidden="true"
    className={cn('[&>svg]:size-3.5', className)}
    {...props}
  >
    {children ?? <ChevronRight className="rtl:rotate-180" />}
  </li>;
}
