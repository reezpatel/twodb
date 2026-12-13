import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input } from "../../design-elements/atoms/input/input";
import { Select } from "../../design-elements/atoms/select/select";
import { Field } from "./field";

const meta = {
  title: "Blocks/UI/Form/Field",
  component: Field,
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  argTypes: { layout: { control: "inline-radio", options: ["stacked", "inline"] } },
  args: { label: "Email address", layout: "stacked", children: null },
  render: (args) => (
    <div className="w-96">
      <Field {...args}>
        <Input type="email" placeholder="you@example.com" />
      </Field>
    </div>
  ),
} satisfies Meta<typeof Field>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithHint: Story = { args: { hint: "We never share your address." } };
export const WithError: Story = { args: { error: "Enter a valid email address." } };
export const Inline: Story = { args: { layout: "inline" } };
export const WithSelect: Story = {
  render: (args) => (
    <div className="w-96">
      <Field {...args} label="SMTP mode">
        <Select options={[{ value: "465", label: "TLS · port 465" }]} defaultValue="465" />
      </Field>
    </div>
  ),
};
