import * as React from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { Button, type ButtonProps } from "../src/button";
import { Card, CardContent, CardHeader, CardTitle } from "../src/card";
import { Popover, PopoverContent, PopoverTrigger } from "../src/popover";
import { Progress } from "../src/primitives";
import { Spinner } from "../src/primitives";
import { cn } from "../src/utils";

export interface ComboboxOption { value: string; label: string; description?: string }
export function Combobox({ value, onChange, options, label, placeholder = "Choose an option" }: { value?: string; onChange?: (value: string) => void; options: ComboboxOption[]; label: string; placeholder?: string }) {
 const [open, setOpen] = React.useState(false); const [query, setQuery] = React.useState(""); const filtered = options.filter((option) => option.label.toLowerCase().includes(query.toLowerCase())); const selected = options.find((option) => option.value === value);
 return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button variant="outline" aria-label={label}>{selected?.label ?? placeholder}<ChevronDown /></Button></PopoverTrigger><PopoverContent size="md" padding="sm"><div className="mb-1 flex items-center gap-2 border-b border-outline px-2 pb-2"><Search className="size-4" /><input role="combobox" aria-label={`Search ${label}`} aria-expanded="true" value={query} onChange={(event) => setQuery(event.target.value)} className="typ-body h-8 min-w-0 flex-1 bg-transparent outline-none" placeholder="Search…" /></div><ul role="listbox" aria-label={label}>{filtered.map((option) => <li key={option.value} role="option" aria-selected={value === option.value}><button type="button" className="typ-body flex w-full items-center gap-2 rounded-sm px-2 py-2 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => { onChange?.(option.value); setOpen(false); }}>{value === option.value ? <Check className="size-4" /> : <span className="size-4" />}<span role="presentation">{option.label}{option.description ? <span className="typ-caption block">{option.description}</span> : null}</span></button></li>)}</ul>{!filtered.length ? <p className="typ-caption px-2 py-3">No matching options.</p> : null}</PopoverContent></Popover>;
}

export interface MenuButtonItem { id: string; label: string; onSelect?: () => void }
export function MenuButton({ label, items, children, variant = "secondary", size = "md" }: { label: string; items: MenuButtonItem[]; children: React.ReactNode; variant?: ButtonProps["variant"]; size?: ButtonProps["size"] }) {
 const [open, setOpen] = React.useState(false);
 const menu = React.useRef<HTMLDivElement>(null);
 const onOpen = (next: boolean) => { setOpen(next); if (next) requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()); };
 return <Popover open={open} onOpenChange={onOpen}><PopoverTrigger asChild><Button variant={variant} size={size} aria-label={label} aria-haspopup="menu">{children}<ChevronDown /></Button></PopoverTrigger><PopoverContent size="sm" padding="sm"><div ref={menu} role="menu" aria-label={label} onKeyDown={(event) => { const choices = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]; const at = choices.indexOf(document.activeElement as HTMLButtonElement); if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); choices[(at + (event.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length]?.focus(); } else if (event.key === "Escape") { event.preventDefault(); setOpen(false); } }}>{items.map((item) => <button key={item.id} type="button" role="menuitem" tabIndex={-1} className="typ-body flex w-full rounded-sm px-2 py-2 text-left outline-none hover:bg-stone focus:bg-stone" onClick={() => { item.onSelect?.(); setOpen(false); }}>{item.label}</button>)}</div></PopoverContent></Popover>;
}

export interface ContextMenuEntry { id: string; label: string; children?: ContextMenuEntry[]; onSelect?: () => void }
export function ContextMenu({ label, items, children }: { label: string; items: ContextMenuEntry[]; children: React.ReactNode }) {
 const [at, setAt] = React.useState<{ x: number; y: number }>();
 const [nested, setNested] = React.useState<string>();
 return <div onContextMenu={(event) => { event.preventDefault(); setAt({ x: event.clientX, y: event.clientY }); }}>{children}{at ? <div className="fixed inset-0 z-50" onClick={() => setAt(undefined)}><div role="menu" aria-label={label} className="fixed min-w-44 rounded-lg border border-outline bg-popover p-1 shadow-xl" style={{ left: at.x, top: at.y }}>{items.map((item) => <div key={item.id} className="relative"><button type="button" role="menuitem" aria-haspopup={item.children ? "menu" : undefined} className="typ-body flex w-full rounded-sm px-2 py-2 text-left hover:bg-stone" onClick={(event) => { event.stopPropagation(); item.children ? setNested(nested === item.id ? undefined : item.id) : (item.onSelect?.(), setAt(undefined)); }}>{item.label}{item.children ? " ›" : ""}</button>{item.children && nested === item.id ? <div role="menu" className="absolute left-full top-0 min-w-40 rounded-lg border border-outline bg-popover p-1 shadow-xl">{item.children.map((child) => <button key={child.id} type="button" role="menuitem" className="typ-body flex w-full rounded-sm px-2 py-2 text-left hover:bg-stone" onClick={() => { child.onSelect?.(); setAt(undefined); }}>{child.label}</button>)}</div> : null}</div>)}</div></div> : null}</div>;
}

export function PreviewCard({ title, description, children }: { title: string; description: string; children: React.ReactNode }) { return <Popover><PopoverTrigger asChild><Button variant="outline">{children}</Button></PopoverTrigger><PopoverContent size="md" padding="none"><Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent><p className="typ-body-muted">{description}</p></CardContent></Card></PopoverContent></Popover>; }

export function ProgressLoader({ value, label, variant = "bar" }: { value?: number; label: string; variant?: "bar" | "circular" | "spinner" }) { if (variant === "spinner") return <Spinner label={label} />; if (variant === "circular") return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} className="grid size-12 place-items-center rounded-full border-4 border-elevation-3 border-t-ink"><span className="typ-caption">{value === undefined ? "" : `${value}%`}</span></div>; return <Progress label={label} value={value} />; }

export function Tooltip({ label, children }: { label: string; children: React.ReactNode }) { return <span className="group/tooltip relative inline-flex"><span>{children}</span><span role="tooltip" className="typ-caption pointer-events-none absolute bottom-full left-1/2 z-50 mb-1 hidden -translate-x-1/2 rounded-sm bg-ink px-2 py-1 whitespace-nowrap text-paper group-hover/tooltip:block group-focus-within/tooltip:block">{label}</span></span>; }

export function Fieldset({ legend, description, children }: { legend: React.ReactNode; description?: React.ReactNode; children: React.ReactNode }) { return <fieldset className="grid gap-3 rounded-lg border border-outline p-4"><legend className="typ-caption-strong px-1">{legend}</legend>{description ? <p className="typ-caption">{description}</p> : null}{children}</fieldset>; }

export { cn as compositeClassNames };

