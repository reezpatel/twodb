import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Archive, Bell, Bot, KeyRound, MessageCircle, Plus, Search, Settings, SquareTerminal } from "lucide-react";
import { Sidebar, type SidebarItem } from "../../../index";
import { Button } from "../../design-elements/atoms/button/button";
import { NavigationSection } from "./stories/partials/NavigationSection";
import { WorkspaceTreeSection } from "./stories/partials/WorkspaceTreeSection";
import { SessionsSection } from "./stories/partials/SessionsSection";
import { ConversationsSection } from "./stories/partials/ConversationsSection";
import { ResourcesSection } from "./stories/partials/ResourcesSection";
import { RowStatesSection } from "./stories/partials/RowStatesSection";
import { StatusSection } from "./stories/partials/StatusSection";
import type { ShowcaseNames } from "./stories/partials/types";

const noop = () => undefined;

function CompleteSidebar() {
  const [activeId, setActiveId] = useState("runners:atlas");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("sessions");
  const [names, setNames] = useState<ShowcaseNames>({
    roadmap: "Product roadmap",
    launch: "Launch checklist",
    auth: "Refactor authentication",
    editable: "Editable resource",
  });
  const onSelect = (item: SidebarItem) => setActiveId(item.id);
  const sectionProps = { activeId, onSelect, query: query.trim().toLowerCase(), noop };

  return (
    <div className="flex h-dvh min-h-[720px] w-full bg-paper">
      <Sidebar
        title="Plugin Sidebar"
        defaultWidth={336}
        minWidth={280}
        maxWidth={480}
        actions={[
          { label: "New item", icon: <Plus />, onClick: noop },
          { label: "Notifications", icon: <Bell />, dot: true, onClick: noop },
        ]}
        tabs={[
          { value: "sessions", label: "Sessions", title: "Sessions", icon: <SquareTerminal /> },
          { value: "chat", label: "Chat", title: "Chat", icon: <MessageCircle /> },
          { value: "agents", label: "Agents", title: "Agents", icon: <Bot /> },
        ]}
        activeTab={tab}
        onTabChange={setTab}
        iconOnlyTabs
        search={{ value: query, onChange: setQuery, placeholder: "Search every section…", label: "Search every sidebar section" }}
        activeId={activeId}
        onSelect={onSelect}
        contentClassName="gap-4"
        footerItems={[
          { id: "jobs", label: "Jobs", icon: <SquareTerminal />, badge: 4 },
          { id: "enrollment", label: "Enrollment keys", icon: <KeyRound /> },
          { id: "archive", label: "Archive", icon: <Archive /> },
          { id: "settings", label: "Settings", icon: <Settings /> },
        ]}
        footer={
          <Button size="sm" width="full">
            <Plus /> New item
          </Button>
        }
      >
        <NavigationSection {...sectionProps} />
        <WorkspaceTreeSection {...sectionProps} names={names} setNames={setNames} />
        <SessionsSection {...sectionProps} tab={tab} names={names} setNames={setNames} />
        <ConversationsSection {...sectionProps} />
        <ResourcesSection {...sectionProps} />
        <RowStatesSection {...sectionProps} names={names} setNames={setNames} />
        <StatusSection {...sectionProps} />
      </Sidebar>
      <main className="hidden min-w-0 flex-1 flex-col justify-between p-8 md:flex">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted/60">Blocks · Business</p>
          <h1 className="mt-2 font-sans text-2xl font-medium text-ink">One shared Sidebar</h1>
          <p className="mt-3 max-w-md text-sm leading-6 text-ink-muted">
            Navigation, workspace trees, sessions, conversations, resources, row states, and feedback patterns share one frame. Resize the panel, search all
            sections, switch tabs, expand trees, or rename a row.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <Search className="size-3.5" />
          <span>
            Selected item: <code className="text-ink">{activeId}</code>
          </span>
        </div>
      </main>
    </div>
  );
}

const meta = {
  title: "Design Elements/Compounds/Sidebar",
  component: Sidebar,
  parameters: { layout: "fullscreen" },
  args: { title: "Plugin Sidebar" },
} satisfies Meta<typeof Sidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The entire plugin sidebar catalog in one large, interactive Sidebar. */
export const Complete: Story = {
  render: () => <CompleteSidebar />,
};
