import type { Meta, StoryObj } from "@storybook/react-vite";
import { EmojiPicker } from "./emoji-picker";

const meta = {
  title: "Blocks/Keypad/EmojiPicker",
  component: EmojiPicker,
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  args: { onPick: () => {} },
  render: (args) => (
    <div className="rounded-lg border border-outline bg-popover shadow-xl">
      <EmojiPicker {...args} />
    </div>
  ),
} satisfies Meta<typeof EmojiPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithRemove: Story = { args: { onRemove: () => {} } };
export const NoResults: Story = {
  render: (args) => (
    <div className="rounded-lg border border-outline bg-popover shadow-xl">
      <EmojiPicker {...args} />
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(canvas.getByPlaceholderText("Filter by group…"), "not-a-group");
    await canvas.findByText("No emoji groups found.");
  },
};
