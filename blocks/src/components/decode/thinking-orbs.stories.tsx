import type { Meta, StoryObj } from "@storybook/react-vite";
import { Orb } from "./thinking-orbs";

const meta = { title: "Blocks/Business/Decode/Thinking Orb", component: Orb, parameters: { layout: "centered" }, args: { state: "reasoning", size: 96, label: "Reasoning" } } satisfies Meta<typeof Orb>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Reasoning: Story = {};
export const Working: Story = { args: { state: "working", variant: "gyro", label: "Working" } };
export const Paused: Story = { args: { state: "searching", variant: "lighthouse", paused: true, label: "Searching" } };
