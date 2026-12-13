import { Eye, Mail, Search, X } from "lucide-react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input } from "./input";
import { Button } from "../button/button";
import { Label } from "../../../ui/form/label";
import { Text } from "../../../ui/text/text";
import { StorySection } from "../../story-section";

const SIZES = ["xs", "sm", "compact", "md", "lg", "title", "heading"] as const;
const APPEARANCES = ["box", "filled", "bare", "soft", "cell", "inline"] as const;
const SPANS = ["xs", "sm", "md", "lg", "full"] as const;

const meta = {
  title: "Design Elements/Atoms/Input",
  component: Input,
  parameters: { layout: "padded" },
  args: { placeholder: "San Francisco", size: "md", appearance: "box", font: "sans", span: "lg", emphasis: "normal", disabled: false },
  argTypes: {
    size: { control: "select", options: SIZES },
    appearance: { control: "select", options: APPEARANCES },
    font: { control: "inline-radio", options: ["sans", "mono"] },
    span: { control: "select", options: [...SPANS, "auto"] },
    emphasis: { control: "inline-radio", options: ["normal", "strong", "done"] },
    numeric: { control: "boolean" },
    disabled: { control: "boolean" },
  },
} satisfies Meta<typeof Input>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Input",
  render: (args) => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection align="end" title="Playground" note="Driven by the controls panel.">
        <Input {...args} />
      </StorySection>

      <StorySection align="end" title="Sizes">
        {SIZES.map((size) => (
          <div key={size} className="grid w-56 gap-1">
            <Text variant="caption">{size}</Text>
            <Input size={size} span="full" placeholder={size} />
          </div>
        ))}
      </StorySection>

      <StorySection align="end" title="Appearance" note="box is the default; filled keeps the border and adds a background fill; the others are for in-place editing and popovers.">
        {APPEARANCES.map((appearance) => (
          <div key={appearance} className="grid w-56 gap-1">
            <Text variant="caption">{appearance}</Text>
            <Input appearance={appearance} span="full" defaultValue={appearance} />
          </div>
        ))}
      </StorySection>

      <StorySection align="end" title="With label & helper text">
        <div className="grid w-72 gap-2">
          <Label htmlFor="in-location">Location</Label>
          <Input id="in-location" span="full" placeholder="San Francisco" />
          <Text variant="caption">Shown on your public profile.</Text>
        </div>
        <div className="grid w-72 gap-2">
          <Label htmlFor="in-email">Email</Label>
          <Input id="in-email" span="full" type="email" placeholder="you@example.com" aria-invalid defaultValue="not-an-email" />
          <Text variant="danger">Enter a valid email address.</Text>
        </div>
      </StorySection>

      <StorySection align="end" title="Icons" note="startIcon and endIcon render inside the field. An end icon can be a control, such as a clear or reveal button.">
        <Input span="md" startIcon={<Search />} placeholder="Search…" />
        <Input span="md" startIcon={<Mail />} type="email" placeholder="you@example.com" />
        <Input span="md" endIcon={<Eye />} type="password" defaultValue="secret" />
        <Input span="md" startIcon={<Search />} endIcon={<Button variant="quiet" size="iconSm" aria-label="Clear"><X /></Button>} defaultValue="Query" />
        <Input span="md" startIcon="$" endIcon="USD" font="mono" numeric defaultValue="120.00" />
      </StorySection>

      <StorySection align="end" title="Filled" note="Bordered with a filled background. Works with icons and every state.">
        <Input span="md" appearance="filled" placeholder="Filled" />
        <Input span="md" appearance="filled" startIcon={<Search />} placeholder="Search…" />
        <Input span="md" appearance="filled" defaultValue="With value" />
        <Input span="md" appearance="filled" disabled placeholder="Disabled" />
        <Input span="md" appearance="filled" aria-invalid defaultValue="Invalid" />
      </StorySection>

      <StorySection align="end" title="Icons by size">
        {(["xs", "sm", "compact", "md", "lg"] as const).map((size) => (
          <Input key={size} size={size} span="sm" startIcon={<Search />} endIcon={<Eye />} placeholder={size} />
        ))}
        <Input span="md" startIcon={<Search />} aria-invalid defaultValue="Invalid" />
        <Input span="md" startIcon={<Search />} disabled placeholder="Disabled" />
      </StorySection>

      <StorySection align="end" title="Types">
        <Input span="md" type="text" placeholder="Text" />
        <Input span="md" type="email" placeholder="Email" />
        <Input span="md" type="password" defaultValue="secret" />
        <Input span="md" type="number" font="mono" numeric defaultValue={1234} />
        <Input span="md" type="search" placeholder="Search…" />
        <Input span="md" type="date" />
      </StorySection>

      <StorySection align="end" title="Font & emphasis">
        <Input span="md" font="mono" defaultValue="const x = 1;" />
        <Input span="md" emphasis="strong" defaultValue="Strong value" />
        <Input span="md" emphasis="done" defaultValue="Completed item" />
      </StorySection>

      <StorySection align="end" title="Widths">
        {SPANS.map((span) => (
          <Input key={span} span={span} placeholder={span} />
        ))}
      </StorySection>

      <StorySection align="end" title="States">
        <Input span="md" placeholder="Default" />
        <Input span="md" defaultValue="Filled" />
        <Input span="md" disabled placeholder="Disabled" />
        <Input span="md" readOnly defaultValue="Read only" />
        <Input span="md" aria-invalid defaultValue="Invalid" />
      </StorySection>
    </div>
  ),
};
