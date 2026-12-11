import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Wrench } from "lucide-react";
import { ExpandableItem, ItemList, ListItem } from "./list";

const meta = { title: "Blocks/UI/List", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Items: Story = {
  render: () => {
    const [open, setOpen] = React.useState<string | null>("a");
    return (
      <ItemList className="max-w-xl">
        <ListItem>Plain row</ListItem>
        <ListItem density="compact">Compact row</ListItem>
        {["a", "b"].map((id) => (
          <ExpandableItem key={id} icon={<Wrench />} title={`tool_${id}`} description="Does a thing" open={open === id} onOpenChange={(o) => setOpen(o ? id : null)}>
            Body for {id}
          </ExpandableItem>
        ))}
      </ItemList>
    );
  },
};
