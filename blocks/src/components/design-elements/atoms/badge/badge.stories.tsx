import type { Meta, StoryObj } from "@storybook/react-vite";
import { AlertTriangle, Box, CheckCircle2, Clock, Sparkles, XCircle } from "lucide-react";
import { Badge, BADGE_TONES } from "./badge";
import { StorySection } from "../../story-section";

const meta = {
  title: "Design Elements/Atoms/Badge",
  component: Badge,
  parameters: { layout: "padded" },
  args: { children: "Badge", tone: "neutral", size: "md", shape: "square", font: "sans", casing: "normal" },
  argTypes: {
    children: { control: "text" },
    tone: { control: "select", options: BADGE_TONES },
    size: { control: "inline-radio", options: ["sm", "md"] },
    shape: { control: "inline-radio", options: ["square", "pill"] },
    font: { control: "inline-radio", options: ["sans", "mono"] },
    casing: { control: "inline-radio", options: ["normal", "upper"] },
    icon: { control: false },
  },
} satisfies Meta<typeof Badge>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Badge",
  render: (args) => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection title="Playground" note="Driven by the controls panel." code={`<Badge tone="neutral">Badge</Badge>`}>
        <Badge {...args} />
      </StorySection>

      <StorySection title="Tones" note="Color carries meaning: info, success, warning and danger describe state; neutral and solid are for plain metadata.">
        {BADGE_TONES.map((tone) => (
          <Badge key={tone} tone={tone}>{tone}</Badge>
        ))}
      </StorySection>

      <StorySection title="Sizes">
        <Badge size="sm">Small</Badge>
        <Badge size="md">Medium</Badge>
        <Badge size="sm" tone="info">Small</Badge>
        <Badge size="md" tone="info">Medium</Badge>
      </StorySection>

      <StorySection title="Shapes">
        <Badge shape="square">Square</Badge>
        <Badge shape="pill">Pill</Badge>
        <Badge shape="pill" tone="success">Pill</Badge>
        <Badge shape="pill" tone="solid">Pill</Badge>
      </StorySection>

      <StorySection title="With icon" note="icon accepts any small glyph: an icon or a dot.">
        <Badge tone="info" icon={<Box />}>Package</Badge>
        <Badge tone="success" icon={<CheckCircle2 />}>Succeeded</Badge>
        <Badge tone="warning" icon={<AlertTriangle />}>Degraded</Badge>
        <Badge tone="danger" icon={<XCircle />}>Failed</Badge>
        <Badge tone="neutral" icon={<Clock />}>Queued</Badge>
        <Badge tone="solid" icon={<Sparkles />}>New</Badge>
        <Badge tone="success" icon={<span className="size-1.5 rounded-full bg-current" />}>Online</Badge>
      </StorySection>

      <StorySection title="Status dot" note="A dot icon makes a compact status indicator.">
        <Badge tone="success" shape="pill" icon={<span className="size-1.5 rounded-full bg-current" />}>running</Badge>
        <Badge tone="warning" shape="pill" icon={<span className="size-1.5 rounded-full bg-current" />}>pending</Badge>
        <Badge tone="danger" shape="pill" icon={<span className="size-1.5 rounded-full bg-current" />}>failed</Badge>
        <Badge tone="neutral" shape="pill" icon={<span className="size-1.5 rounded-full bg-current" />}>idle</Badge>
      </StorySection>

      <StorySection title="Font & casing" note="mono suits identifiers, methods and events; upper suits short categories.">
        <Badge font="mono">user.created</Badge>
        <Badge font="mono" tone="info">GET</Badge>
        <Badge font="mono" tone="success">POST</Badge>
        <Badge font="mono" tone="warning">PATCH</Badge>
        <Badge font="mono" tone="danger">DELETE</Badge>
        <Badge casing="upper">stdio</Badge>
        <Badge casing="upper" tone="info" size="md">beta</Badge>
      </StorySection>

      <StorySection title="Counts & tags">
        <Badge shape="pill">3</Badge>
        <Badge shape="pill" tone="solid">12</Badge>
        <Badge shape="pill" tone="danger">99+</Badge>
        <Badge>#design</Badge>
        <Badge>#storybook</Badge>
        <Badge tone="info">claude-code</Badge>
      </StorySection>
    </div>
  ),
};
