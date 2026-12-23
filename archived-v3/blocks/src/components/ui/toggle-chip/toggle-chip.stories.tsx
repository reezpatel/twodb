import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ToggleChip, ToggleChipGroup } from "./toggle-chip";

const meta = { title: "Blocks/UI/ToggleChip", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Single: Story = {
  render: () => (
    <div className="flex gap-2">
      <ToggleChip>Idle</ToggleChip>
      <ToggleChip active>Active</ToggleChip>
      <ToggleChip disabled>Disabled</ToggleChip>
      <ToggleChip shape="box" active>http</ToggleChip>
    </div>
  ),
};

export const Group: Story = {
  render: () => {
    const [v, setV] = React.useState<string[]>([]);
    return <ToggleChipGroup allLabel="All spaces" options={[{ id: "p", label: "Personal" }, { id: "w", label: "Work" }]} value={v} onChange={setV} />;
  },
};
