import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bot, FolderPlus, MessageCircle, Plus, SquareTerminal } from "lucide-react";
import * as React from "react";
import { SidebarRow } from "../ui/sidebar-panel/sidebar-panel";
import { AgentGroup, SessionRow, SidebarFrame, SidebarScroll, SessionGroup } from "./session-sidebar";

const meta = { title: "Blocks/Business/Decode Sidebar", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Sessions: Story = {
  render: () => {
    const [tab, setTab] = React.useState("sessions");
    const [collapsed, setCollapsed] = React.useState(false);
    const noop = () => undefined;
    return (
      <div className="h-[560px]">
        <SidebarFrame
          title={tab === "agents" ? "Agents" : "Sessions"}
          actions={[{ label: "Add directory", icon: <FolderPlus />, onClick: noop }]}
          tabs={[
            { value: "sessions", label: "Sessions", icon: <SquareTerminal className="size-4" /> },
            { value: "chat", label: "Chat", icon: <MessageCircle className="size-4" /> },
            { value: "agents", label: "Agents", icon: <Bot className="size-4" /> },
          ]}
          tab={tab}
          onTabChange={setTab}
          footer={<SidebarRow label="Settings" onClick={noop} />}
        >
          <SidebarScroll>
            {tab === "agents" ? (
              <AgentGroup heading="custom" agents={[{ id: "a", name: "Reviewer", deletable: true, hint: "repo" }]} activeId="a" onOpen={noop} onDelete={noop} />
            ) : (
              <SessionGroup label="twodb" collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} actions={[{ label: "New session", icon: <Plus className="size-3.5" />, onClick: noop }]}>
                <SessionRow session={{ id: "1", title: "Refactor auth", status: "running", marker: "ip" }} active onOpen={noop} onRename={noop} onMark={noop} onArchive={noop} onDelete={noop} />
                <SessionRow session={{ id: "2", title: "Fix flaky test", status: "attention", marker: "at" }} onOpen={noop} onRename={noop} onMark={noop} onArchive={noop} onDelete={noop} />
              </SessionGroup>
            )}
          </SidebarScroll>
        </SidebarFrame>
      </div>
    );
  },
};
