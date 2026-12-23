import { Bell, MessageCircle, Plus } from "lucide-react";
import { ChannelAvatar, ChatListTabs, DirectAvatar, Sidebar, type SidebarItem, type PresenceStatus } from "@twodb/blocks";
import type { Channel, ConversationList, Member } from "../../../lib/chat-client";

/** Searchable conversation index for the selected isolated list group. */
export interface ChannelSidebarProps {
  lists: ConversationList[];
  activeListId: string | null;
  onListChange: (id: string) => void;
  onAddList: () => void;
  conversations: Channel[];
  activeChannelId: string | null;
  myUserId: string | null;
  channelTitle: (channel: Channel) => string;
  online: Set<string>;
  previews: Record<string, string>;
  search: string;
  unreadNotifications: number;
  onSearchChange: (value: string) => void;
  onSelect: (channelId: string) => void;
  onCreateChannel: () => void;
  onStartDm: () => void;
  onOpenNotifications: () => void;
}

export function ChannelSidebar(props: ChannelSidebarProps) {
  const query = props.search.trim().toLowerCase();
  const matches = (conversation: Channel) =>
    !query ||
    props.channelTitle(conversation).toLowerCase().includes(query) ||
    conversation.topic?.toLowerCase().includes(query) ||
    conversation.members.some((member) => member.name.toLowerCase().includes(query));
  const groups = props.conversations.filter((conversation) => conversation.kind === "channel" && matches(conversation));
  const dms = props.conversations.filter((conversation) => conversation.kind === "dm" && matches(conversation));
  const activeListName = props.lists.find((list) => list.id === props.activeListId)?.name ?? "Chats";
  const conversationItems: SidebarItem[] = groups.map((conversation) => ({
    id: conversation.id,
    media: <ChannelAvatar avatarUrl={conversation.avatarUrl} readOnly={conversation.isReadOnly} />,
    label: conversation.name,
    description: props.previews[conversation.id] ?? conversation.topic ?? "Conversation",
    badge: conversation.unreadCount || undefined,
    variant: "detailed",
    onSelect: () => props.onSelect(conversation.id),
  }));
  const directItems: SidebarItem[] = dms.map((conversation) => {
    const other = conversation.members.find((member) => !(member.type === "user" && member.userId === props.myUserId));
    return {
      id: conversation.id,
      media: <ToodleDirectAvatar member={other} online={props.online} readOnly={conversation.isReadOnly} />,
      label: props.channelTitle(conversation),
      description: props.previews[conversation.id] ?? "Direct message",
      badge: conversation.unreadCount || undefined,
      variant: "detailed",
      onSelect: () => props.onSelect(conversation.id),
    };
  });

  return (
    <Sidebar
      title={activeListName}
      search={{ value: props.search, onChange: props.onSearchChange, placeholder: "Search conversations" }}
      actions={[
        { id: "new-dm", label: "Start a new direct message", icon: <Plus />, onClick: props.onStartDm },
        {
          id: "notifications",
          label: "Open notifications",
          icon: <Bell />,
          dot: props.unreadNotifications > 0,
          onClick: props.onOpenNotifications,
        },
      ]}
      toolbar={
        <ChatListTabs
          tabs={props.lists.map((list) => ({ id: list.id, name: list.name, isDefault: list.isDefault, unread: list.unreadCount }))}
          activeId={props.activeListId}
          onSelect={props.onListChange}
          onAdd={props.onAddList}
          defaultIcon={<MessageCircle className="size-4 shrink-0" strokeWidth={1.5} />}
        />
      }
      activeId={props.activeChannelId}
      sections={[
        {
          id: "conversations",
          label: "Conversations",
          actions: [{ id: "create-conversation", label: "Create conversation", icon: <Plus />, onClick: props.onCreateChannel }],
          items: conversationItems,
          empty: query ? "No conversations found." : "No conversations in this list.",
        },
        ...(dms.length || !query
          ? [
              {
                id: "direct-messages",
                label: "Direct messages",
                actions: [{ id: "start-dm", label: "Start direct message", icon: <Plus />, onClick: props.onStartDm }],
                items: directItems,
                empty: "No direct messages in this list.",
              },
            ]
          : []),
      ]}
    />
  );
}

function ToodleDirectAvatar({ member, online, readOnly }: { member?: Member; online: Set<string>; readOnly: boolean }) {
  const status: PresenceStatus = member?.type === "bot" ? "bot" : member?.userId && online.has(member.userId) ? "online" : "offline";
  return <DirectAvatar name={member?.name ?? "?"} emoji={member?.avatarEmoji} isBot={member?.type === "bot"} status={status} readOnly={readOnly} />;
}
