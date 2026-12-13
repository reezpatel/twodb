import { BookOpen, MessageCircle, ScrollText } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, Sidebar, type SidebarSectionData } from "@twodb/blocks";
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
  const sections: SidebarSectionData[] = [
    {
      id: "settings-pages",
      items: PAGES.map((page) => ({
        id: page.id,
        icon: <page.icon />,
        label: page.label,
        active: tab === page.id,
        onSelect: () => setTab(page.id),
      })),
    },
  ];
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
        <Sidebar
          title="Settings"
          sections={sections}
          className="w-44 sm:w-52"
          defaultWidth={208}
          minWidth={176}
          maxWidth={208}
          resizable={false}
          contentClassName="gap-0.5"
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
          {tab === "instruction" ? <GlobalInstructionView /> : tab === "chat" ? <ChatAgentView /> : <SkillsSettingsView agents={agents} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
