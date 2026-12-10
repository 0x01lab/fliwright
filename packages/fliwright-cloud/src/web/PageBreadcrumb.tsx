import { Fragment, type ReactNode } from 'react';
import { Link, type LinkOptions } from '@tanstack/react-router';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from './components/ui/breadcrumb.js';

export function PageBreadcrumb({ parents, current }: {
  parents: ReadonlyArray<{ label: string; destination: LinkOptions }>;
  current: ReactNode;
}) {
  return <Breadcrumb aria-label="面包屑导航">
    <BreadcrumbList>
      {parents.map(({ label, destination }) => <Fragment key={destination.to}>
        <BreadcrumbItem>
          <BreadcrumbLink render={<Link {...destination} activeOptions={{ exact: true }} />}>{label}</BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator />
      </Fragment>)}
      <BreadcrumbItem><BreadcrumbPage>{current}</BreadcrumbPage></BreadcrumbItem>
    </BreadcrumbList>
  </Breadcrumb>;
}
