import { BookOpen, MessageCircle, ScrollText } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, SidebarPanel, SidebarRow } from "@twodb/blocks";
import type { AgentInfo } from "../../../lib/decode-client.js";
import { ChatAgentView } from "../ChatAgentView.js";
import { GlobalInstructionView } from "../GlobalInstructionView.js";
import { SkillsSettingsView } from "../SkillsSettingsView.js";
import { useSettingsNav, type SettingsTabId } from "../hooks/useSettingsNav.js";

const PAGES: Array<{ id: SettingsTabId; label: string; icon: typeof ScrollText }> = [
  { id: "instruction", label: "Global instruction", icon: ScrollText },
  { id: "chat", label: "Chat", icon: MessageCircle },
  { id: "skills", label: "Skills", icon: BookOpen },
];

/** Settings dialog: its own sidenav on the left, the selected page on the right. Add a page to PAGES + the switch below. */
export function SettingsDialog({ agents, onClose }: { agents: AgentInfo[]; onClose: () => void }) {
  const { tab, setTab } = useSettingsNav();
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent size="app">
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">Workspace and app settings</DialogDescription>
        <SidebarPanel heading="Settings" className="w-44 gap-0.5 sm:w-52">
          {PAGES.map((p) => (
            <SidebarRow key={p.id} icon={<p.icon />} label={p.label} active={tab === p.id} aria-current={tab === p.id ? "page" : undefined} onClick={() => setTab(p.id)} />
          ))}
        </SidebarPanel>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">{tab === "instruction" ? <GlobalInstructionView /> : tab === "chat" ? <ChatAgentView /> : <SkillsSettingsView agents={agents} />}</div>
      </DialogContent>
    </Dialog>
  );
}
