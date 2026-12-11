import type { Meta, StoryObj } from "@storybook/react-vite";
import { Select } from "./select";

const meta = {
  title: "Blocks/UI/Form/Select",
  component: Select,
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  argTypes: { size: { control: "inline-radio", options: ["sm", "compact", "md", "lg"] }, span: { control: "inline-radio", options: ["full", "auto", "xs", "sm", "md", "lg"] } },
  args: { size: "md", span: "full" },
  render: (args) => (
    <div className="w-72">
      <Select {...args}>
        <option>TLS · port 465</option>
        <option>STARTTLS · port 587</option>
      </Select>
    </div>
  ),
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Small: Story = { args: { size: "sm" } };
export const Compact: Story = { args: { size: "compact" } };
export const Large: Story = { args: { size: "lg" } };
export const AutoWidth: Story = { args: { span: "auto" } };
export const Disabled: Story = { args: { disabled: true } };
export const Invalid: Story = { args: { "aria-invalid": true } };
