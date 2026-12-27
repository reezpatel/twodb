import { useState } from "react";
import { Button, Drawer } from "@twodb/blocks/atoms";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";
import { AttachedDrawerExample } from "./DrawerPush";

export function DrawerExample() { const [open, setOpen] = useState(false); const [side, setSide] = useState<"left" | "right" | "top" | "bottom">("right"); return <AtomShowcase title="Drawer" description="A modal edge panel or an attached drawer that pushes the app layout."><AtomSection id="drawer-sides" title="Overlay sides" count={4}><div className="flex flex-wrap gap-3 px-4 py-5">{(["left", "right", "top", "bottom"] as const).map((item) => <Button key={item} variant="secondary" onClick={() => { setSide(item); setOpen(true); }}>{item}</Button>)}</div><Drawer open={open} onOpenChange={setOpen} title={`${side} drawer`} side={side}><p className="typ-body-muted">Overlay drawers lock page scrolling. On a small screen, side drawers become a bottom sheet. Set mobileSheet={false} to keep the side.</p></Drawer></AtomSection><AtomUsage label="Drawer" code={`<Drawer open={open} onOpenChange={setOpen} title="Settings" side="right">Content</Drawer>`} />
   <AttachedDrawerExample />
   <AtomUsage label="Attached drawer" code={`<AppShell>\n  <AppShellBody>\n    <AppShellMain>...</AppShellMain>\n    <Drawer mode="push" open={open} onOpenChange={setOpen} title="Details" size={320}>\n      Content\n    </Drawer>\n  </AppShellBody>\n</AppShell>`} />
  </AtomShowcase>; }
