import type { Meta, StoryObj } from "@storybook/react-vite";
import { Alert } from "./alert";
import { StorySection } from "../../story-section";

const TONES = ["neutral", "info", "success", "warning", "danger"] as const;

const MESSAGES: Record<(typeof TONES)[number], string> = {
  neutral: "Something happened.",
  info: "Inbox synced.",
  success: "Account connected.",
  warning: "Host not yet approved.",
  danger: "Authentication failed.",
};

const ACTIONS: Record<(typeof TONES)[number], string> = {
  neutral: "Details",
  info: "View",
  success: "Open",
  warning: "Approve",
  danger: "Retry",
};

const meta = {
  title: "Design Elements/Atoms/Alert",
  component: Alert,
  parameters: { layout: "padded" },
  args: { tone: "info", layout: "box", bordered: true, icon: true, children: "Inbox synced." },
  argTypes: {
    children: { control: "text" },
    tone: { control: "select", options: TONES },
    layout: { control: "inline-radio", options: ["box", "banner"] },
    bordered: { control: "boolean" },
    icon: { control: "boolean" },
    action: { control: false },
    role: { control: "text" },
  },
} satisfies Meta<typeof Alert>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Alert",
  render: (args) => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection title="Playground" note="Driven by the controls panel." code={`<Alert tone="info" icon>Inbox synced.</Alert>`}>
        <Alert {...args} className="w-full" />
      </StorySection>

      <StorySection title="Tones" note="Text and the 3px left accent take the tone's color. danger announces as an alert (role=alert); the others as status.">
        <div className="grid w-full gap-2">
          {TONES.map((tone) => (
            <Alert key={tone} tone={tone}>{MESSAGES[tone]}</Alert>
          ))}
        </div>
      </StorySection>

      <StorySection title="With icon" note="icon uses the tone's default icon, or pass your own node." code={`<Alert tone="warning" icon>Host not yet approved.</Alert>`}>
        <div className="grid w-full gap-2">
          {TONES.map((tone) => (
            <Alert key={tone} tone={tone} icon>{MESSAGES[tone]}</Alert>
          ))}
        </div>
      </StorySection>

      <StorySection title="With action" note="The action button is colored to match the tone." code={`<Alert tone="warning" icon action={{ label: "Approve", onClick }}>Host not yet approved.</Alert>`}>
        <div className="grid w-full gap-2">
          {TONES.map((tone) => (
            <Alert key={tone} tone={tone} icon action={{ label: ACTIONS[tone], onClick: () => {} }}>{MESSAGES[tone]}</Alert>
          ))}
        </div>
      </StorySection>

      <StorySection title="Without border" note="Alerts are bordered by default; bordered={false} removes the hairline." code={`<Alert tone="info" icon bordered={false}>Inbox synced.</Alert>`}>
        <div className="grid w-full gap-2">
          {TONES.map((tone) => (
            <Alert key={tone} tone={tone} icon bordered={false} action={{ label: ACTIONS[tone], onClick: () => {} }}>{MESSAGES[tone]}</Alert>
          ))}
        </div>
      </StorySection>

      <StorySection title="Banner" note={'layout="banner" is a full-bleed bar with flush edges and no left accent.'}>
        <div className="grid w-full gap-2">
          <Alert tone="warning" layout="banner" icon action={{ label: "Upgrade", onClick: () => {} }}>Your trial ends in 3 days.</Alert>
          <Alert tone="danger" layout="banner" icon>Connection lost. Retrying…</Alert>
        </div>
      </StorySection>

      <StorySection title="Longer content">
        <Alert tone="warning" icon action={{ label: "Approve", onClick: () => {} }} className="w-full max-w-xl">
          This host hasn't been approved yet. Commands you send will wait in the queue until an administrator approves it, which usually takes a few minutes.
        </Alert>
      </StorySection>
    </div>
  ),
};
