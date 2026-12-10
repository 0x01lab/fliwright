// Adapted from shadcn/ui (base-mira); uses the Cloud theme.
import React from 'react';
import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { cn } from '../../lib/utils.js';

const DropdownMenu = MenuPrimitive.Root;
const DropdownMenuLinkItem = MenuPrimitive.LinkItem;
const DropdownMenuSeparator = MenuPrimitive.Separator;

function DropdownMenuTrigger(props: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

function DropdownMenuContent({ align = 'start', sideOffset = 4, className, ...props }: MenuPrimitive.Popup.Props &
  Pick<MenuPrimitive.Positioner.Props, 'align' | 'sideOffset'>) {
  return <MenuPrimitive.Portal>
    <MenuPrimitive.Positioner align={align} sideOffset={sideOffset} className="isolate z-50 outline-none">
      <MenuPrimitive.Popup data-slot="dropdown-menu-content" className={cn(
        'max-h-(--available-height) min-w-32 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none',
        className,
      )} {...props} />
    </MenuPrimitive.Positioner>
  </MenuPrimitive.Portal>;
}

function DropdownMenuItem({ className, variant = 'default', ...props }: MenuPrimitive.Item.Props & {
  variant?: 'default' | 'destructive';
}) {
  return <MenuPrimitive.Item data-slot="dropdown-menu-item" data-variant={variant} className={cn(
    'flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 py-1 text-xs/relaxed outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0',
    variant === 'destructive' && 'text-destructive data-highlighted:bg-destructive/10 data-highlighted:text-destructive',
    className,
  )} {...props} />;
}

export { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLinkItem, DropdownMenuSeparator };
