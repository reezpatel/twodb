import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChatThread, ChatBubble } from "./chat-thread";

const meta = { title: "Blocks/Membrain/ChatThread", component: ChatThread, parameters: { layout: "fullscreen" } } satisfies Meta<typeof ChatThread>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <div className="flex h-[420px] flex-col">
      <ChatThread followKey={3}>
        <ChatBubble from="user">What changed in the roadmap this week?</ChatBubble>
        <ChatBubble from="assistant">Three tickets moved to review and one was closed.</ChatBubble>
        <ChatBubble from="error">Zia could not reach its runner.</ChatBubble>
      </ChatThread>
    </div>
  ),
};
