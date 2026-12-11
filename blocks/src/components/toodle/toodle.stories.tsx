import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bell, MessageCircle, Plus } from "lucide-react";
import { Select } from "../ui/select/select";
import { AttachmentChip, NotificationItem, PickerField, ReactionChip, ReplyPreview } from "./chat-parts";
import { ChannelAvatar, ChatEmptyRow, ChatListTabs, ChatRow, ChatSection, ChatSidebar, ChatSidebarAction, DirectAvatar } from "./chat-sidebar";
import * as React from "react";

const meta = { title: "Blocks/Business/Toodle", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const noop = () => {};

export const Sidebar: Story = {
  render: () => {
    const [q, setQ] = React.useState("");
    return (
      <div className="h-[560px]">
        <ChatSidebar
          title="Chats"
          search={q}
          onSearchChange={setQ}
          actions={
            <>
              <ChatSidebarAction label="New DM" icon={<Plus />} onClick={noop} />
              <ChatSidebarAction label="Notifications" icon={<Bell />} dot onClick={noop} />
            </>
          }
          tabs={<ChatListTabs tabs={[{ id: "a", name: "Messages", isDefault: true, unread: 2 }, { id: "b", name: "Work", unread: 0 }]} activeId="a" onSelect={noop} onAdd={noop} defaultIcon={<MessageCircle className="size-4" />} />}
        >
          <ChatSection label="Conversations" addLabel="Create conversation" onAdd={noop}>
            <ChatRow active avatar={<ChannelAvatar />} label="general" preview="Welcome" unread={3} onClick={noop} />
            <ChatEmptyRow>Nothing else.</ChatEmptyRow>
          </ChatSection>
          <ChatSection label="Direct messages" addLabel="Start direct message" onAdd={noop}>
            <ChatRow active={false} avatar={<DirectAvatar name="Ada Lovelace" status="online" />} label="Ada" preview="Hi" unread={0} onClick={noop} />
          </ChatSection>
        </ChatSidebar>
      </div>
    );
  },
};

export const Parts: Story = {
  render: () => (
    <div className="flex max-w-md flex-col gap-3 p-4">
      <ReplyPreview author="ada" text="Original message" onCancel={noop} />
      <AttachmentChip filename="notes.pdf" onRemove={noop} />
      <div className="flex gap-2">
        <ReactionChip emoji="👍" count={2} reacted own={false} onClick={noop} />
        <ReactionChip emoji="🎉" count={1} reacted={false} own={false} onClick={noop} />
      </div>
      <NotificationItem item={{ id: "1", icon: "@", title: "Mention", body: "Ada mentioned you", time: "now", unread: true }} onClick={noop} />
      <PickerField icon={<Bell size={14} />} description="Helper bot">
        <Select>
          <option>Bot one</option>
        </Select>
      </PickerField>
    </div>
  ),
};
