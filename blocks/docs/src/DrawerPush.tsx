import { useState } from "react";
import { Button, Drawer, Stack } from "@twodb/blocks/atoms";
import { AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain } from "@twodb/blocks/elements";
import { AtomSection } from "./AtomShowcase";

type Side = "left" | "right" | "top" | "bottom";

function PushContent({ vertical }: { vertical: boolean }) {
 return (
  <AppShellMain>
   <AppShellHeader bordered inset="default"><h3>Main workspace</h3></AppShellHeader>
   <AppShellContent className="p-5"><Stack gap="sm"><h4>Attached, not floating</h4><p className="typ-body-muted max-w-lg">This content is still interactive. Its available {vertical ? "height" : "width"} changes as the attached drawer opens and closes.</p><p className="typ-caption">Place {vertical ? "top and bottom drawers directly inside AppShellMain" : "left and right drawers directly inside AppShellBody"}.</p></Stack></AppShellContent>
  </AppShellMain>
 );
}

export function AttachedDrawerExample() {
 const [open, setOpen] = useState(true);
 const [side, setSide] = useState<Side>("right");
 const horizontal = side === "left" || side === "right";
 const drawer = <Drawer mode="push" open={open} onOpenChange={setOpen} title="Project details" side={side} size={horizontal ? 280 : 160} minSize={220} maxSize={420} resizable><p className="typ-body-muted">The workspace gives this {side} drawer its space without being covered or locked.</p></Drawer>;

 return (
  <AtomSection id="drawer-push" title="Attached / push" description="Joins the AppShell flex layout and shrinks its sibling content. No backdrop or scroll lock.">
   <div className="flex flex-wrap gap-3 border-b border-outline px-4 py-4">
    <Button onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Open"} attached drawer</Button>
    <Stack direction="row" gap="xs">
     {(["left", "right", "top", "bottom"] as const).map((item) => <Button key={item} variant={side === item ? "primary" : "outline"} onClick={() => { setSide(item); setOpen(true); }}>{item}</Button>)}
    </Stack>
   </div>
   <div className="h-[26rem] overflow-hidden">
    <AppShell>
     {horizontal ? (
      <AppShellBody>
       {side === "left" ? drawer : null}
       <PushContent vertical={false} />
       {side === "right" ? drawer : null}
      </AppShellBody>
     ) : (
      <>
       {side === "top" ? drawer : null}
       <PushContent vertical />
       {side === "bottom" ? drawer : null}
      </>
     )}
    </AppShell>
   </div>
  </AtomSection>
 );
}
