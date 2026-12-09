import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SpacePicker } from "./space-picker";

const spaces = [
  { id: "engineering", name: "Engineering" },
  { id: "research", name: "Research" },
  { id: "operations", name: "Operations" },
];

const meta = {
  title: "Blocks/UI/Form/SpacePicker",
  component: SpacePicker,
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  args: { spaces, selected: [], onChange: () => {} },
} satisfies Meta<typeof SpacePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllSpaces: Story = {
  args: { selected: [] },
};

export const Selected: Story = {
  args: { selected: ["engineering"] },
};

export const Empty: Story = {
  args: { spaces: [], selected: [] },
};

export const Interactive: Story = {
  render: function Render(args) {
    const [selected, setSelected] = useState<string[]>([]);
    return <SpacePicker {...args} selected={selected} onChange={setSelected} />;
  },
};
