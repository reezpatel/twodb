import type { Meta, StoryObj } from "@storybook/react-vite";
import { InlineEdit } from "./inline-edit";

const meta = {
  title: "Blocks/Business/Decode/Inline Edit",
  component: InlineEdit,
  parameters: { layout: "centered" },
  args: { value: "Code reviewer", placeholder: "Name this agent", onSave: async () => undefined },
} satisfies Meta<typeof InlineEdit>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Title: Story = {};
export const Subtitle: Story = { args: { textSize: "subtitle", value: "Reviews changes for correctness" } };
export const EmptyRequired: Story = { args: { value: "", required: true } };
