import type { Meta, StoryObj } from "@storybook/react-vite";
import * as React from "react";
import { PlanList, type PlanStep } from "./plan-list";

const items: PlanStep[] = [
  { id: "audit", title: "Audit existing controls", status: "done" },
  { id: "migrate", title: "Migrate the screens", activeTitle: "Migrating the screens", status: "in_progress" },
  { id: "verify", title: "Run verification", status: "pending" },
  { id: "blocked", title: "Resolve unavailable service", status: "blocked", detail: "Waiting for a connection" },
];

const meta = { title: "Blocks/Business/Decode/Plan List", component: PlanList, parameters: { layout: "padded" }, args: { items } } satisfies Meta<typeof PlanList>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Controlled: Story = {
  render: () => {
    const [open, setOpen] = React.useState(false);
    return <PlanList items={items} open={open} onOpenChange={setOpen} />;
  },
};
export const Empty: Story = { args: { items: [], loading: true } };
