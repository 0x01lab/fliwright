import type { ReactNode } from 'react';
import { Skeleton } from './components/ui/skeleton.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table.js';
import { cn } from './lib/utils.js';

/** One table column: its heading, shared width classes, and loading placeholder width. */
export type ListColumn = {
  /** Column heading; pass a visually hidden label for action columns. */
  header?: ReactNode;
  /** Width and responsive classes shared by the heading and its cells. */
  className?: string;
  /** Skeleton bar width while the list loads. */
  skeletonWidth?: string;
};

/**
 * The list surface shared by Cloud collection tables.
 * While `loading` is set it keeps the column headings and renders skeleton rows,
 * then switches to `renderRow`, or to `empty` once the collection is known to be empty.
 */
export function ListTable<T>({
  label,
  labelledBy,
  columns,
  items,
  renderRow,
  loading = false,
  loadingRows = 6,
  loadingLabel = '正在加载…',
  empty,
  className,
}: {
  label?: string;
  labelledBy?: string;
  columns: readonly ListColumn[];
  items: readonly T[];
  renderRow: (item: T, index: number) => ReactNode;
  loading?: boolean;
  loadingRows?: number;
  loadingLabel?: string;
  empty: ReactNode;
  className?: string;
}) {
  if (loading) {
    return <>
      <span role="status" className="sr-only">{loadingLabel}</span>
      <Table aria-label={label} aria-labelledby={labelledBy} aria-busy="true" className={className}>
        <TableHeader>
          <TableRow>{columns.map((column, index) => <TableHead key={index} className={column.className}>{column.header}</TableHead>)}</TableRow>
        </TableHeader>
        <TableBody>
          {Array.from({ length: loadingRows }, (_, row) => <TableRow key={row} data-ui="list-skeleton-row">
            {columns.map((column, index) => <TableCell key={index} className={column.className}>
              <Skeleton className={cn('h-3.5', column.skeletonWidth ?? (index === 0 ? 'w-2/3' : 'w-1/2'))} />
            </TableCell>)}
          </TableRow>)}
        </TableBody>
      </Table>
    </>;
  }
  if (!items.length) return <>{empty}</>;
  return <Table aria-label={label} aria-labelledby={labelledBy} className={className}>
    <TableHeader>
      <TableRow>{columns.map((column, index) => <TableHead key={index} className={column.className}>{column.header}</TableHead>)}</TableRow>
    </TableHeader>
    <TableBody>{items.map(renderRow)}</TableBody>
  </Table>;
}

/**
 * Skeleton rows for card or list surfaces that are not tables.
 * Announce the wait once and keep the placeholder shapes out of the accessibility tree.
 */
export function ListSkeleton({ rows = 4, className, itemClassName, loadingLabel = '正在加载…' }: {
  rows?: number;
  className?: string;
  itemClassName?: string;
  loadingLabel?: string;
}) {
  return <div role="status" aria-busy="true" className={cn('grid gap-2 p-3', className)} data-ui="list-skeleton">
    <span className="sr-only">{loadingLabel}</span>
    {Array.from({ length: rows }, (_, index) => <div key={index} aria-hidden="true" className={cn('flex items-center gap-3 rounded-md px-1', itemClassName)}>
      <Skeleton className="size-5 shrink-0 rounded-full" />
      <div className="grid min-w-0 flex-1 gap-1.5">
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="h-3 w-3/4" />
      </div>
    </div>)}
  </div>;
}
