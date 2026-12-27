import { useState } from "react";
import { SidebarShell } from "@twodb/blocks/compound";
import { Badge, Stack } from "@twodb/blocks/atoms";
import { ChartColumn, Route, Settings } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const items = [{ id: "connections", label: "Connections", icon: <Route /> }, { id: "usage", label: "Usage", icon: <ChartColumn /> }, { id: "settings", label: "Settings", icon: <Settings /> }];

function Demo({ defaultOpen }: { defaultOpen?: boolean }) {
 const [active, setActive] = useState("connections");
 return (
  <div className="h-80 overflow-hidden">
   <SidebarShell defaultOpen={defaultOpen} sidebar={{ title: "TwoRouter", items, activeId: active, onSelect: (item) => setActive(item.id), defaultWidth: 220, resizable: false }} way={[{ label: "TwoRouter" }, { label: items.find((item) => item.id === active)!.label }]} actions={<Badge size="sm" tone="success">Online</Badge>}>
    <Stack padding="lg"><p className="typ-body-muted">The page is here. Use the first button of the header to hide the menu.</p></Stack>
   </SidebarShell>
  </div>
 );
}

export function SidebarShellExample() {
 return (
  <AtomShowcase title="Sidebar shell" description="An app with a menu, a header, and a button that shows and hides the menu." category="compound">
   <AtomSection id="shell-open" title="Open at first"><Demo /></AtomSection>
   <AtomSection id="shell-closed" title="Closed at first"><Demo defaultOpen={false} /></AtomSection>
   <AtomUsage label="Sidebar shell" code={`<SidebarShell\n  sidebar={{ title: "TwoRouter", items, activeId, onSelect }}\n  way={[{ label: "TwoRouter", href: "/" }, { label: "Usage" }]}\n>\n  <Page>Content</Page>\n</SidebarShell>`} />
  </AtomShowcase>
 );
}
