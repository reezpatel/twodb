import { useState } from "react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger, Input, Stack } from "@twodb/blocks/atoms";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function DialogExample() {
 const [saved, setSaved] = useState(false);
 return (
  <AtomShowcase title="Dialog primitives" description="Accessible modal primitives that can be composed for any workflow.">
   <AtomSection id="dialog-default" title="Modal dialog" description="Focus management, Escape, an overlay, and accessible labelling are built in.">
    <div className="flex flex-wrap items-center gap-4 px-4 py-5"><Dialog><DialogTrigger asChild><Button>Open dialog</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Project settings</DialogTitle><DialogDescription>Update the shared project name and description.</DialogDescription></DialogHeader><Stack gap="md"><label htmlFor="dialog-name" className="typ-caption-strong">Project name</label><Input id="dialog-name" defaultValue="Design system" /><p className="typ-body-muted">Dialog content stays composable. Use FormDialog or ConfirmDialog for standard actions.</p></Stack><DialogFooter><DialogTrigger asChild><Button variant="secondary">Cancel</Button></DialogTrigger><DialogTrigger asChild><Button onClick={() => setSaved(true)}>Save changes</Button></DialogTrigger></DialogFooter></DialogContent></Dialog><p className="typ-caption">{saved ? "Changes saved." : "Opens at the viewport center."}</p></div>
   </AtomSection>

   <div className="grid gap-6 lg:grid-cols-2">
    <AtomSection id="dialog-sizes" title="Dialog sizes" count={3}>
     <div className="flex flex-wrap gap-3 px-4 py-5">{(["sm", "md", "lg"] as const).map((size) => <Dialog key={size}><DialogTrigger asChild><Button variant="secondary">{size}</Button></DialogTrigger><DialogContent size={size}><DialogHeader><DialogTitle>{size.toUpperCase()} dialog</DialogTitle><DialogDescription>The size variant controls the maximum content width.</DialogDescription></DialogHeader><p className="typ-body-muted">Use the smallest size that gives the workflow enough room.</p></DialogContent></Dialog>)}</div>
    </AtomSection>
    <AtomSection id="dialog-no-close" title="Explicit dismissal">
     <div className="px-4 py-5"><Dialog><DialogTrigger asChild><Button variant="outline">Open confirmation</Button></DialogTrigger><DialogContent size="sm" showClose={false}><DialogHeader><DialogTitle>Continue editing?</DialogTitle><DialogDescription>The close icon can be removed when the choices should be explicit.</DialogDescription></DialogHeader><DialogFooter><DialogTrigger asChild><Button variant="secondary">Go back</Button></DialogTrigger><DialogTrigger asChild><Button>Continue</Button></DialogTrigger></DialogFooter></DialogContent></Dialog></div>
    </AtomSection>
   </div>

   <AtomUsage label="Dialog primitives" code={`<Dialog>\n  <DialogTrigger asChild><Button>Open dialog</Button></DialogTrigger>\n  <DialogContent>\n    <DialogHeader>\n      <DialogTitle>Project settings</DialogTitle>\n      <DialogDescription>Update this project.</DialogDescription>\n    </DialogHeader>\n  </DialogContent>\n</Dialog>`} />
  </AtomShowcase>
 );
}

