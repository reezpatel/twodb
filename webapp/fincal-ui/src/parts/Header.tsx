import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, Stack, Text } from "@twodb/blocks";
import { MoreVertical } from "lucide-react";
import type { ReactNode } from "react";

export interface MenuEntry { label: string; onSelect: () => void; disabled?: boolean }

/** The actions behind three dots. */
export function Menu({ label, items, size }: { label: string; items: MenuEntry[]; size?: "sm" }) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><IconButton label={label} size={size}><MoreVertical /></IconButton></DropdownMenuTrigger>
    <DropdownMenuContent layer="top">{items.map((item) => <DropdownMenuItem key={item.label} disabled={item.disabled} onSelect={item.onSelect}>{item.label}</DropdownMenuItem>)}</DropdownMenuContent>
  </DropdownMenu>;
}

/** The small head of a page: its title, the main action as an icon, and the others in a menu. */
export function Header({ title, action, menu }: { title: string; action?: { label: string; icon: ReactNode; onSelect: () => void; disabled?: boolean }; menu?: MenuEntry[] }) {
  return <Stack direction="row" align="center" justify="between" gap="sm" className="mb-3">
    <Text as="h2" type="heading-6" className="min-w-0 truncate">{title}</Text>
    <Stack direction="row" gap="xs">
      {action ? <IconButton label={action.label} variant="outline" disabled={action.disabled} onClick={action.onSelect}>{action.icon}</IconButton> : null}
      {menu?.length ? <Menu label={`More actions for ${title}`} items={menu} /> : null}
    </Stack>
  </Stack>;
}
