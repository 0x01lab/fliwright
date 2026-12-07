// Adapted from shadcn/ui Chart (radix-mira). Series use Cloud theme variables
// directly so the chart container works under the console's style-src policy.
import React, { type ComponentProps } from 'react';
import { ResponsiveContainer } from 'recharts';
import { cn } from '../../lib/utils.js';

export function ChartContainer({ children, className, ...props }: Omit<ComponentProps<'div'>, 'children'> & {
  children: ComponentProps<typeof ResponsiveContainer>['children'];
}) {
  return <div data-slot="chart" className={cn(
    'flex min-w-0 justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-surface]:outline-none',
    className,
  )} {...props}>
    <ResponsiveContainer minWidth={0} initialDimension={{ width: 0, height: 0 }}>
      {children}
    </ResponsiveContainer>
  </div>;
}
