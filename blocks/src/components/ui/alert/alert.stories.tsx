import type { Meta, StoryObj } from "@storybook/react-vite";
import { Alert } from "./alert";

const meta = {
  title: "Blocks/UI/Alert",
  component: Alert,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  argTypes: { tone: { control: "select", options: ["neutral", "info", "success", "warning", "danger"] } },
  args: { tone: "neutral", children: "Something happened." },
} satisfies Meta<typeof Alert>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Neutral: Story = {};
export const Info: Story = { args: { tone: "info", children: "Inbox synced." } };
export const Success: Story = { args: { tone: "success", children: "Account connected." } };
export const Warning: Story = { args: { tone: "warning", children: "Host not yet approved." } };
export const Danger: Story = { args: { tone: "danger", children: "Authentication failed." } };
