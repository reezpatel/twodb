import { useState } from "react";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from "@twodb/blocks/atoms";
import { ChevronDown } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function CollapsibleExample() { const [open, setOpen] = useState(false); return <AtomShowcase title="Collapsible" description="Show or hide one region of content."><AtomSection id="collapsible-default" title="Default"><Collapsible open={open} onOpenChange={setOpen} className="px-4 py-4"><CollapsibleTrigger asChild><Button variant="outline">Details <ChevronDown /></Button></CollapsibleTrigger><CollapsibleContent className="typ-body-muted mt-3">This content expands and collapses without losing its place.</CollapsibleContent></Collapsible></AtomSection><AtomSection id="collapsible-ghost" title="Ghost variant"><Collapsible variant="ghost" defaultOpen className="px-4 py-4"><CollapsibleTrigger asChild><Button variant="ghost">More details <ChevronDown /></Button></CollapsibleTrigger><CollapsibleContent className="typ-body-muted mt-3">The ghost variant has no outer border or surface.</CollapsibleContent></Collapsible></AtomSection><AtomUsage label="Collapsible" code={`<Collapsible><CollapsibleTrigger>Details</CollapsibleTrigger><CollapsibleContent>Content</CollapsibleContent></Collapsible>`} /></AtomShowcase>; }

export { DrawerExample } from "./Drawer";
