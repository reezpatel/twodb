import { useState } from "react";
import { RibbonButton, RibbonShell } from "@twodb/blocks/compound";
import { Avatar, Stack } from "@twodb/blocks/atoms";
import { ChartColumn, House, Mail, Route } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const apps = [{ id: "home", label: "Home", icon: <House /> }, { id: "mail", label: "Mail", icon: <Mail /> }, { id: "router", label: "TwoRouter", icon: <Route /> }, { id: "usage", label: "Usage", icon: <ChartColumn /> }];

export function RibbonShellExample() {
 const [active, setActive] = useState("home");
 return (
  <AtomShowcase title="Ribbon shell" description="A frame around several apps: a thin ribbon with their icons, and the open one beside it." category="compound">
   <AtomSection id="ribbon" title="Apps">
    <div className="h-80 overflow-hidden">
     <RibbonShell label="Apps" items={apps.map((a) => ({ ...a, href: "#ribbon-shell", active: a.id === active, onOpen: () => setActive(a.id) }))} end={<RibbonButton label="Your account"><Avatar name="Nora Lind" size="sm" /></RibbonButton>}>
      <Stack padding="lg"><p className="typ-body-muted">{apps.find((a) => a.id === active)!.label} is here, with a menu of its own. On a small screen the ribbon is at the bottom.</p></Stack>
     </RibbonShell>
    </div>
   </AtomSection>
   <AtomUsage label="Ribbon shell" code={`<RibbonShell label="Apps" items={apps} start={<WorkspaceMenu />} end={<AccountMenu />}>\n  <OpenApp />\n</RibbonShell>`} />
  </AtomShowcase>
 );
}
