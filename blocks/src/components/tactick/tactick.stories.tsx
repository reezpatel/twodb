import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { ColorInput } from "../ui/form/color-input";
import { TimelineBar, TimelineMilestone, TimelineRowLabel } from "./timeline";
import { Picker, PickerTrigger, type PickerOption } from "./picker";

const meta = { title: "Blocks/Business/Tactick", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const options: PickerOption[] = [
  { id: "todo", label: "Todo" },
  { id: "doing", label: "In progress", hint: "wip" },
  { id: "done", label: "Done" },
];

export const SinglePicker: Story = {
  render: () => {
    const [v, setV] = useState<string | null>("todo");
    return <Picker searchable clearLabel="No status" options={options} value={v} onChange={setV} trigger={<PickerTrigger>{v ?? "None"}</PickerTrigger>} />;
  },
};

export const MultiPicker: Story = {
  render: () => {
    const [v, setV] = useState<string[]>(["done"]);
    return <Picker multiple options={options} value={v} onChange={setV} trigger={<PickerTrigger>{v.length} selected</PickerTrigger>} />;
  },
};

export const Timeline: Story = {
  render: () => (
    <div className="relative h-24 w-96 border border-outline">
      <TimelineMilestone left={0} width={160} state="active">
        Sprint 1
      </TimelineMilestone>
      <div className="relative mt-14 flex h-8">
        <TimelineRowLabel labelWidth={100} indent>
          Row
        </TimelineRowLabel>
        <TimelineBar left={110} width={120} color="var(--ion-deep)" progress={0.4} />
      </div>
    </div>
  ),
};

export const ColorField: Story = {
  render: () => {
    const [color, setColor] = useState("#6366f1");
    return <ColorInput value={color} onChange={setColor} aria-label="Label color" />;
  },
};
