import type { Meta, StoryObj } from "@storybook/react-vite";
import { Switch } from "./switch";
import { StorySection } from "../../story-section";
import { Label } from "../../../ui/form/label";

const meta = {
  title: "Design Elements/Atoms/Switch",
  component: Switch,
  parameters: { layout: "padded" },
  args: { defaultChecked: true, size: "md", disabled: false },
  argTypes: { size: { control: "inline-radio", options: ["sm", "md"] }, disabled: { control: "boolean" } },
} satisfies Meta<typeof Switch>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Switches: Story = {
  render: (args) => (
    <div className="grid gap-8 bg-paper p-6">
      <StorySection title="Playground">
        <Switch {...args} aria-label="Enable setting" />
      </StorySection>
      <StorySection title="Sizes and states">
        <Switch size="sm" aria-label="Small switch" />
        <Switch size="sm" defaultChecked aria-label="Small checked switch" />
        <Switch size="md" aria-label="Medium switch" />
        <Switch size="md" defaultChecked aria-label="Medium checked switch" />
        <Switch size="md" disabled aria-label="Disabled switch" />
        <Switch size="md" defaultChecked disabled aria-label="Disabled checked switch" />
      </StorySection>
      <StorySection title="With label">
        <div className="flex items-center gap-2">
          <Switch id="automatic-sync" defaultChecked />
          <Label htmlFor="automatic-sync">Sync automatically</Label>
        </div>
      </StorySection>
    </div>
  ),
};
