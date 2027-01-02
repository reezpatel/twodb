import { Stack, Text } from "@twodb/blocks";
import type { ReactNode } from "react";

/** A list from edge to edge, as the phone shows what larger screens show as cards. */
export function List({ label, children }: { label: string; children: ReactNode }) {
  return <ul aria-label={label} className="-mx-4 divide-y divide-outline border-y border-outline">{children}</ul>;
}

/** What it is on the left, how much on the right. `actions` stand beside the row's own button. */
export function Row({ title, sub, value, onOpen, actions }: { title: string; sub?: ReactNode; value?: ReactNode; onOpen?: () => void; actions?: ReactNode }) {
  const text = <>
    <Stack grow gap="xs" className="min-w-0"><Text type="body-bold" className="truncate">{title}</Text>{sub ? <Text type="caption" className="truncate">{sub}</Text> : null}</Stack>
    {value !== undefined ? <span className="shrink-0 text-right">{value}</span> : null}
  </>;
  return <li className="flex items-center">
    {onOpen
      ? <button type="button" className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left hover:bg-stone/50" onClick={onOpen}>{text}</button>
      : <div className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3">{text}</div>}
    {actions ? <span className="shrink-0 pr-2">{actions}</span> : null}
  </li>;
}
