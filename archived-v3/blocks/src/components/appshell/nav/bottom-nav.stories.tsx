import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CalendarDays, ContactRound, Mail, MessageSquare } from "lucide-react";
import { BottomNav } from "./bottom-nav";

const meta = { title: "Blocks/AppShell/Nav/BottomNav", component: BottomNav, parameters: { layout: "fullscreen" } } satisfies Meta<typeof BottomNav>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { items: [], activeId: "messages", onSelect: () => {} },
  render: () => {
    const [active, setActive] = React.useState("messages");
    return (
      <div className="flex h-80 flex-col justify-end bg-paper">
        <BottomNav
          activeId={active}
          onSelect={setActive}
          items={[
            { id: "mail", label: "Mail", icon: <Mail /> },
            { id: "calendar", label: "Calendar", icon: <CalendarDays /> },
            { id: "messages", label: "Messages", icon: <MessageSquare />, badge: 3 },
            { id: "contacts", label: "Contacts", icon: <ContactRound /> },
          ]}
        />
      </div>
    );
  },
};

export const IconsOnly: Story = {
  args: { items: [], activeId: "messages", onSelect: () => {} },
  render: () => {
    const [active, setActive] = React.useState("messages");
    return (
      <div className="flex h-80 flex-col justify-end bg-paper">
        <BottomNav
          showLabels={false}
          tone="elevated"
          activeId={active}
          onSelect={setActive}
          items={[
            { id: "mail", label: "Mail", icon: <Mail /> },
            { id: "calendar", label: "Calendar", icon: <CalendarDays /> },
            { id: "messages", label: "Messages", icon: <MessageSquare />, badge: 3 },
            { id: "contacts", label: "Contacts", icon: <ContactRound /> },
          ]}
        />
      </div>
    );
  },
};
