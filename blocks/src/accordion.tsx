import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "./utils";

export interface AccordionItem { id: string; title: React.ReactNode; content: React.ReactNode; disabled?: boolean }
export interface AccordionProps { items: AccordionItem[]; defaultOpen?: string[]; open?: string[]; onOpenChange?: (ids: string[]) => void; multiple?: boolean; className?: string }

/** A divided list of expandable sections; state can be controlled or local. */
export function Accordion({ items, defaultOpen = [], open, onOpenChange, multiple = false, className }: AccordionProps) {
 const [local, setLocal] = React.useState(defaultOpen);
 const expanded = open ?? local;
 function toggle(id: string) { const next = expanded.includes(id) ? expanded.filter((item) => item !== id) : multiple ? [...expanded, id] : [id]; setLocal(next); onOpenChange?.(next); }
 return <div data-slot="accordion" className={cn("divide-y divide-outline", className)}>{items.map((item) => { const isOpen = expanded.includes(item.id); const contentId = `accordion-${item.id}-content`; return <div key={item.id} data-slot="accordion-item" data-state={isOpen ? "open" : "closed"}><button type="button" disabled={item.disabled} aria-expanded={isOpen} aria-controls={contentId} onClick={() => toggle(item.id)} className="typ-body flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep disabled:pointer-events-none disabled:opacity-45"><ChevronRight aria-hidden className={cn("size-4 shrink-0 transition-transform", isOpen && "rotate-90")} /><span role="presentation" className="min-w-0 flex-1">{item.title}</span></button><div id={contentId} role="region" aria-hidden={!isOpen} inert={!isOpen} data-state={isOpen ? "open" : "closed"} className={cn("typ-body-muted grid px-11 transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none", isOpen ? "grid-rows-[1fr] pb-4 opacity-100" : "grid-rows-[0fr] pb-0 opacity-0")}><div className="min-h-0 overflow-hidden">{item.content}</div></div></div>; })}</div>;
}

