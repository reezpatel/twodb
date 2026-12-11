import { Bell, MessageCircle, Plus } from "lucide-react";
import {
  ChannelAvatar,
  ChatEmptyRow,
  ChatListTabs,
  ChatRow,
  ChatSection,
  ChatSidebar,
  ChatSidebarAction,
  DirectAvatar,
  type PresenceStatus,
} from "@twodb/blocks";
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

  return (
    <ChatSidebar
      title={activeListName}
      search={props.search}
      onSearchChange={props.onSearchChange}
      actions={
        <>
          <ChatSidebarAction label="Start a new direct message" icon={<Plus />} onClick={props.onStartDm} />
          <ChatSidebarAction label="Open notifications" icon={<Bell />} dot={props.unreadNotifications > 0} onClick={props.onOpenNotifications} />
        </>
      }
      tabs={
        <ChatListTabs
          tabs={props.lists.map((list) => ({ id: list.id, name: list.name, isDefault: list.isDefault, unread: list.unreadCount }))}
          activeId={props.activeListId}
          onSelect={props.onListChange}
          onAdd={props.onAddList}
          defaultIcon={<MessageCircle className="size-4 shrink-0" strokeWidth={1.5} />}
        />
      }
    >
        <ChatSection label="Conversations" onAdd={props.onCreateChannel} addLabel="Create conversation">
          {groups.length ? (
            groups.map((conversation) => (
              <ChatRow
                key={conversation.id}
                active={conversation.id === props.activeChannelId}
                avatar={<ChannelAvatar avatarUrl={conversation.avatarUrl} readOnly={conversation.isReadOnly} />}
                label={conversation.name}
                preview={props.previews[conversation.id] ?? conversation.topic ?? "Conversation"}
                unread={conversation.unreadCount}
                onClick={() => props.onSelect(conversation.id)}
              />
            ))
          ) : (
            <ChatEmptyRow>{query ? "No conversations found." : "No conversations in this list."}</ChatEmptyRow>
          )}
        </ChatSection>

        {dms.length || !query ? (
          <ChatSection label="Direct messages" onAdd={props.onStartDm} addLabel="Start direct message">
            {dms.length ? (
              dms.map((conversation) => {
                const other = conversation.members.find((member) => !(member.type === "user" && member.userId === props.myUserId));
                return (
                  <ChatRow
                    key={conversation.id}
                    active={conversation.id === props.activeChannelId}
                    avatar={<ToodleDirectAvatar member={other} online={props.online} readOnly={conversation.isReadOnly} />}
                    label={props.channelTitle(conversation)}
                    preview={props.previews[conversation.id] ?? "Direct message"}
                    unread={conversation.unreadCount}
                    onClick={() => props.onSelect(conversation.id)}
                  />
                );
              })
            ) : (
              <ChatEmptyRow>No direct messages in this list.</ChatEmptyRow>
            )}
          </ChatSection>
        ) : null}
    </ChatSidebar>
  );
}

function ToodleDirectAvatar({ member, online, readOnly }: { member?: Member; online: Set<string>; readOnly: boolean }) {
  const status: PresenceStatus = member?.type === "bot" ? "bot" : member?.userId && online.has(member.userId) ? "online" : "offline";
  return <DirectAvatar name={member?.name ?? "?"} emoji={member?.avatarEmoji} isBot={member?.type === "bot"} status={status} readOnly={readOnly} />;
}
