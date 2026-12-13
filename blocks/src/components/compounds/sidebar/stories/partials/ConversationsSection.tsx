import { Plus } from "lucide-react";
import { SidebarSection, type SidebarItem } from "../../index";
import { ChannelAvatar, DirectAvatar } from "../../../../toodle/chat-navigation-parts";
import type { ShowcaseSectionProps } from "./types";

const conversations: SidebarItem[] = [
  { id: "design", label: "Design systems", description: "Mina: I added the new sidebar states.", media: <ChannelAvatar />, variant: "detailed", badge: 3 },
  {
    id: "engineering",
    label: "Engineering",
    description: "Reez: Packages are ready to deploy.",
    media: <ChannelAvatar />,
    variant: "detailed",
    trailing: <span className="text-[10px] text-ink-muted">2m</span>,
  },
  {
    id: "mina",
    label: "Mina Patel",
    description: "Can you review the navigation API?",
    media: <DirectAvatar name="Mina Patel" status="online" />,
    variant: "detailed",
    badge: 1,
  },
  {
    id: "aadi",
    label: "Aadi",
    description: "Working on the workspace tree",
    media: <DirectAvatar name="Aadi" emoji="🤖" isBot status="bot" />,
    variant: "detailed",
  },
];

/** Toodle-style avatar, preview, presence and unread rows. */
export function ConversationsSection({ activeId, onSelect, query, noop }: ShowcaseSectionProps) {
  const filtered = conversations.filter((item) => `${item.label} ${item.description}`.toLowerCase().includes(query));
  return (
    <>
      <SidebarSection
        label="Conversations"
        actions={[{ label: "Create conversation", icon: <Plus />, onClick: noop }]}
        items={filtered.filter((item) => ["design", "engineering"].includes(item.id))}
        activeId={activeId}
        onSelectItem={onSelect}
        empty="No matching conversations"
      />
      <SidebarSection
        label="Direct messages"
        actions={[{ label: "Start direct message", icon: <Plus />, onClick: noop }]}
        items={filtered.filter((item) => ["mina", "aadi"].includes(item.id))}
        activeId={activeId}
        onSelectItem={onSelect}
        empty="No matching people"
      />
    </>
  );
}
