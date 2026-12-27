import { useState } from "react";
import { Button, Input, Popover, PopoverContent, PopoverTrigger, Stack, Switch, type PopoverPlacement } from "@twodb/blocks/atoms";
import { Settings } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const groups: { side: string; placements: readonly PopoverPlacement[] }[] = [
 { side: "Top", placements: ["top-start", "top-center", "top-end"] },
 { side: "Right", placements: ["right-start", "right-center", "right-end"] },
 { side: "Bottom", placements: ["bottom-start", "bottom-center", "bottom-end"] },
 { side: "Left", placements: ["left-start", "left-center", "left-end"] },
];

export function PopoverExample() {
 const [saved, setSaved] = useState(false);
 const [notifications, setNotifications] = useState(true);
 return (
  <AtomShowcase title="Popover" description="Lightweight contextual content anchored to its trigger.">
   <AtomSection id="popover-settings" title="Default" description="Placement is bottom-start by default. The content shifts within the viewport before trying another side.">
    <div className="px-4 py-5"><Popover><PopoverTrigger asChild><Button variant="outline"><Settings /> Workspace settings</Button></PopoverTrigger><PopoverContent size="md" padding="md"><Stack gap="md"><p className="typ-body-bold">Workspace settings</p><label htmlFor="popover-name" className="typ-caption-strong">Workspace name</label><Input id="popover-name" defaultValue="Design system" /><Stack direction="row" align="center" justify="between"><label htmlFor="popover-notifications" className="typ-body">Notifications</label><Switch id="popover-notifications" checked={notifications} onCheckedChange={setNotifications} /></Stack><Button size="sm" onClick={() => setSaved(true)}>{saved ? "Saved" : "Save settings"}</Button></Stack></PopoverContent></Popover></div>
   </AtomSection>
   <AtomSection id="popover-placements" title="Trigger-relative placements" count={12} description="The suffix aligns the start, center, or end of the popover with the corresponding trigger edge.">
    <div className="grid gap-5 px-4 py-5 md:grid-cols-2">
     {groups.map((group) => <Stack key={group.side} gap="sm"><p className="typ-caption-strong">{group.side}</p><div className="flex flex-wrap gap-2">{group.placements.map((placement) => <Popover key={placement}><PopoverTrigger asChild><Button variant="secondary" size="sm">{placement}</Button></PopoverTrigger><PopoverContent placement={placement} size="sm" padding="md"><p className="typ-body-bold">{placement}</p><p className="typ-caption mt-2">Positioned relative to this trigger.</p></PopoverContent></Popover>)}</div></Stack>)}
    </div>
   </AtomSection>
   <AtomSection id="popover-collision" title="Viewport collision handling" description="Triggers near the document edges demonstrate shifting first, then flipping if the requested side has no room.">
    <div className="grid grid-cols-3 gap-2 px-4 py-5 sm:gap-4">
     {(["top-start", "top-center", "top-end", "left-center", "bottom-center", "right-center", "bottom-start", "bottom-center", "bottom-end"] as const).map((placement, index) => <div key={`${placement}-${index}`} className={index === 4 ? "flex justify-center" : index === 2 || index === 5 || index === 8 ? "flex justify-end" : "flex"}><Popover><PopoverTrigger asChild><Button variant="outline" size="sm">Edge {index + 1}</Button></PopoverTrigger><PopoverContent placement={placement} size="sm" padding="md"><p className="typ-body-bold">Kept in view</p><p className="typ-caption mt-2">This content remains visible even when the trigger is close to a viewport edge.</p></PopoverContent></Popover></div>)}
    </div>
   </AtomSection>
   <AtomSection id="popover-sizes" title="Popover sizes" count={3}>
    <div className="flex flex-wrap gap-3 px-4 py-5">{(["sm", "md", "lg"] as const).map((size) => <Popover key={size}><PopoverTrigger asChild><Button variant="secondary">{size}</Button></PopoverTrigger><PopoverContent size={size} padding="md"><p className="typ-body-bold">{size.toUpperCase()} popover</p><p className="typ-caption mt-2">The size variant sets the content width, capped by the available viewport.</p></PopoverContent></Popover>)}</div>
   </AtomSection>
   <AtomUsage label="Popover" code={`<Popover>\n  <PopoverTrigger asChild><Button>Settings</Button></PopoverTrigger>\n  <PopoverContent placement="top-center" size="md">\n    Contextual controls\n  </PopoverContent>\n</Popover>`} />
  </AtomShowcase>
 );
}

