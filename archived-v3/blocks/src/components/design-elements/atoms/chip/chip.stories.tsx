import * as React from "react";
import { Bell, Box, Cloud, Flame, Star } from "lucide-react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Chip, CHIP_TONES, CHIP_ZONES } from "./chip";
import { Text } from "../../../ui/text/text";
import { StorySection } from "../../story-section";

const meta = {
  title: "Design Elements/Atoms/Chip",
  component: Chip,
  parameters: { layout: "padded" },
  args: { children: "Ion beam", zone: "ion", tone: "none", size: "md", selected: false, dot: undefined, disabled: false },
  argTypes: {
    children: { control: "text" },
    zone: { control: "select", options: [undefined, ...CHIP_ZONES] },
    tone: { control: "select", options: ["none", ...CHIP_TONES] },
    size: { control: "inline-radio", options: ["sm", "md"] },
    selected: { control: "boolean" },
    dot: { control: "boolean" },
    disabled: { control: "boolean" },
  },
} satisfies Meta<typeof Chip>;

export default meta;
type Story = StoryObj<typeof meta>;

const ZONE_LABEL: Record<(typeof CHIP_ZONES)[number], string> = {
  ion: "Ion beam",
  tritium: "Tritium target",
  transmute: "Transmutation target",
  materials: "Materials testing",
};

function Toggleable({ zone, children }: { zone?: (typeof CHIP_ZONES)[number]; children: React.ReactNode }) {
  const [on, setOn] = React.useState(false);
  return <Chip zone={zone} selected={on} onClick={() => setOn(!on)}>{children}</Chip>;
}

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Chip",
  render: (args) => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection title="Playground" note="Driven by the controls panel." code={`<Chip zone="ion" selected>Ion beam</Chip>`}>
        <Chip {...args} />
      </StorySection>

      <StorySection title="Sizes" note="md is the default." code={`<Chip size="sm" zone="ion">Ion beam</Chip>`}>
        <Chip size="sm" zone="ion">Small</Chip>
        <Chip size="md" zone="ion">Medium</Chip>
        <Chip size="sm" icon={<Star />} selected>Small</Chip>
        <Chip size="md" icon={<Star />} selected>Medium</Chip>
        <Chip size="sm" tone="success">Small</Chip>
        <Chip size="md" tone="success">Medium</Chip>
      </StorySection>

      <StorySection title="Zones" note="Zone dots identify which part of a system a chip refers to. They are not status colors.">
        {CHIP_ZONES.map((zone) => (
          <Chip key={zone} zone={zone}>{ZONE_LABEL[zone]}</Chip>
        ))}
      </StorySection>

      <StorySection title="Selected" note="selected switches to the stone fill and ink text; the chip reports aria-pressed.">
        {CHIP_ZONES.map((zone) => (
          <Chip key={zone} zone={zone} selected>{ZONE_LABEL[zone]}</Chip>
        ))}
      </StorySection>

      <StorySection title="Tones" note="Semantic status chips. A tone overrides the selected styling and is not a toggle.">
        {CHIP_TONES.map((tone) => (
          <Chip key={tone} tone={tone}>{tone}</Chip>
        ))}
      </StorySection>

      <StorySection title="Plain" note="Without a zone or tone there is no dot.">
        <Chip>Unselected</Chip>
        <Chip selected>Selected</Chip>
      </StorySection>

      <StorySection title="With icon" note="icon replaces the dot. It works with zones, tones and the selected state." code={`<Chip icon={<Star />} selected>Starred</Chip>`}>
        <Chip icon={<Box />}>Package</Chip>
        <Chip icon={<Star />} selected>Starred</Chip>
        <Chip icon={<Cloud />} zone="ion">Cloud</Chip>
        <Chip icon={<Flame />} tone="warning">Hot</Chip>
        <Chip icon={<Bell />} tone="info">Alerts</Chip>
        <Chip icon={<Box />} disabled>Disabled</Chip>
      </StorySection>

      <StorySection title="Dot" note="dot overrides whether the dot shows.">
        <Chip zone="ion" dot={false}>Hidden dot</Chip>
        <Chip zone="tritium" dot>Shown dot</Chip>
      </StorySection>

      <StorySection title="Interactive" note="Click to toggle a chip's selected state.">
        {CHIP_ZONES.map((zone) => (
          <Toggleable key={zone} zone={zone}>{ZONE_LABEL[zone]}</Toggleable>
        ))}
      </StorySection>

      <StorySection title="Disabled">
        <Chip zone="ion" disabled>Ion beam</Chip>
        <Chip zone="ion" selected disabled>Ion beam</Chip>
        <Chip tone="danger" disabled>danger</Chip>
      </StorySection>

      <StorySection title="In a row" code={false}>
        <Text variant="muted">Parts:</Text>
        {CHIP_ZONES.map((zone, i) => (
          <Chip key={zone} zone={zone} selected={i < 2}>{ZONE_LABEL[zone]}</Chip>
        ))}
      </StorySection>
    </div>
  ),
};
