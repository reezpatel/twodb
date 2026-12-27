import { useState } from "react";
import { Button } from "@twodb/blocks/atoms";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@twodb/blocks/compound";
import { ChevronDown, Copy, ExternalLink } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function MenuExample() {
 const [selected, setSelected] = useState("");
 return (
  <AtomShowcase category="compound" title="Menu" description="A composed action surface with keyboard navigation and menu semantics.">
   <AtomSection id="menu-default" title="Dropdown menu" description="Use a menu for a list of actions, including a destructive action separated from the rest.">
    <div className="flex flex-wrap items-center gap-4 px-4 py-5"><DropdownMenu><DropdownMenuTrigger asChild><Button variant="secondary">Project actions <ChevronDown /></Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuLabel>Project</DropdownMenuLabel><DropdownMenuItem onSelect={() => setSelected("Project duplicated.")}><Copy /> Duplicate project</DropdownMenuItem><DropdownMenuItem onSelect={() => setSelected("Opening in a new tab.")}><ExternalLink /> Open in new tab</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => setSelected("Project archived.")}>Archive project</DropdownMenuItem></DropdownMenuContent></DropdownMenu><p className="typ-caption">{selected || "Choose an action from the menu."}</p></div>
   </AtomSection>
   <AtomSection id="menu-selection" title="Selection and shortcuts" description="Menu items compose with icons, labels, separators, and optional shortcut hints.">
    <div className="px-4 py-5"><DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline">View options <ChevronDown /></Button></DropdownMenuTrigger><DropdownMenuContent className="w-56"><DropdownMenuLabel>View</DropdownMenuLabel><DropdownMenuItem>Compact rows</DropdownMenuItem><DropdownMenuItem>Show hidden fields</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem>Reset to defaults</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>
   </AtomSection>
   <AtomUsage label="Menu" code={`<DropdownMenu>\n  <DropdownMenuTrigger asChild><Button>Project actions</Button></DropdownMenuTrigger>\n  <DropdownMenuContent>\n    <DropdownMenuItem>Duplicate project</DropdownMenuItem>\n  </DropdownMenuContent>\n</DropdownMenu>`} />
  </AtomShowcase>
 );
}

