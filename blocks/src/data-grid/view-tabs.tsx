import * as React from "react";
import { ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../../compound/dropdown-menu";
import { cn } from "../utils";

export interface ViewTab {
  id: string;
  name: string;
  icon?: React.ReactNode;
}
export interface ViewTabsProps {
  label: string;
  tabs: readonly ViewTab[];
  active: string;
  onPick: (id: string) => void;
  /** Right behind the tabs, such as the menu of the active one. */
  after?: React.ReactNode;
  /** At the end of the line, or below if there is not enough room. */
  actions?: React.ReactNode;
}
/** Views of the same things, one of which is shown, with what can be done with it. */
export function ViewTabs({ label, tabs, active, onPick, after, actions }: ViewTabsProps) {
  const list = React.useRef<HTMLUListElement>(null);
  React.useEffect(() => {
    const [l, e] = [list.current, list.current?.querySelector<HTMLElement>("[aria-current]")];
    if (!l || !e) return;
    const [a, b] = [l.getBoundingClientRect(), e.getBoundingClientRect()];
    if (b.left < a.left) l.scrollLeft -= a.left - b.left;
    else if (b.right > a.right) l.scrollLeft += b.right - a.right;
  }, [active, tabs.length]);
  return (
    <div data-slot="view-tabs" className="typ-body flex shrink-0 flex-wrap items-center gap-x-3 border-b border-outline px-2 ">
      <nav aria-label={label} className="flex min-w-0 flex-[1_1_12rem] items-center gap-0.5">
        <ul ref={list} className="flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none]">
          {tabs.map((t) => (
            <li key={t.id} className="shrink-0">
              <button
                type="button"
                aria-current={t.id === active || undefined}
                onClick={() => onPick(t.id)}
                className={cn(
                  "typ-body flex h-10 max-w-48 items-center gap-1.5 border-b-2 border-transparent px-2.5 leading-5 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)] [&_svg]:size-4 [&_svg]:shrink-0",
                  t.id === active && "typ-body-bold border-ink ",
                )}
              >
                {t.icon}
                <span role="presentation" className="truncate">{t.name}</span>
              </button>
            </li>
          ))}
        </ul>
        <span role="presentation" className="flex shrink-0 items-center">{after}</span>
      </nav>
      {actions ? <div className="ml-auto flex min-h-10 flex-wrap items-center gap-1">{actions}</div> : null}
    </div>
  );
}

export interface TotalPickProps {
  /** What it is about, for screen readers. */
  label: string;
  value: string;
  /** What it shows. Without it, only a hint when the mouse is there. */
  children?: React.ReactNode;
  options: readonly { value: string; label: string }[];
  onPick: (value: string) => void;
}
/** Below a column: its total, and a menu to choose which one. */
export function TotalPick({ label, value, children, options, onPick }: TotalPickProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} className="group/total flex h-full min-w-0 max-w-full flex-1 items-center justify-end gap-1 rounded-sm px-1 typ-body outline-none hover:bg-ink/[0.05] focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]">
          {children ? (
            <span role="presentation" className="truncate leading-5 tabular-nums">{children}</span>
          ) : (
            <span className="flex items-center gap-1 typ-hint opacity-0 group-hover/total:opacity-100 group-focus-visible/total:opacity-100 group-data-[state=open]/total:opacity-100 pointer-coarse:opacity-100">
              Total <ChevronDown aria-hidden className="size-3" />
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8}>
        <DropdownMenuRadioGroup value={value} onValueChange={onPick}>
          {options.map((o) => <DropdownMenuRadioItem key={o.value} value={o.value}>{o.label}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
/** Beside something large, such as entries that can be dragged into it. */
export const AsideList = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <aside aria-label={label} data-slot="aside-list" className="flex w-60 shrink-0 flex-col gap-2 overflow-y-auto border-l border-outline p-3">
    {children}
  </aside>
);
