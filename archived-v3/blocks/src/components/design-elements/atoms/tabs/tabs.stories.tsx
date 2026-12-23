import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bell, ShieldCheck, UserRound } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./tabs";
import { Badge } from "../badge/badge";
import { Text } from "../../../ui/text/text";
import { StorySection } from "../../story-section";

const VARIANTS = ["default", "button", "line"] as const;
const SIZES = ["sm", "md"] as const;

const ITEMS = [
  { value: "profile", label: "Profile", icon: UserRound },
  { value: "security", label: "Security", icon: ShieldCheck },
  { value: "notifications", label: "Notifications", icon: Bell },
];

const meta = {
  title: "Design Elements/Atoms/Tabs",
  component: Tabs,
  parameters: { layout: "padded" },
  args: {},
} satisfies Meta<typeof Tabs>;

export default meta;
type Story = StoryObj<typeof meta>;

type ListProps = { variant?: (typeof VARIANTS)[number]; size?: (typeof SIZES)[number]; shape?: "default" | "pill" };

function Demo({ icons = false, content = false, ...list }: ListProps & { icons?: boolean; content?: boolean }) {
  return (
    <Tabs defaultValue="profile">
      <TabsList {...list}>
        {ITEMS.map((i) => (
          <TabsTrigger key={i.value} value={i.value}>
            {icons ? <i.icon /> : null} {i.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {content
        ? ITEMS.map((i) => (
            <TabsContent key={i.value} value={i.value}>
              <Text variant="muted">{i.label} settings.</Text>
            </TabsContent>
          ))
        : null}
    </Tabs>
  );
}

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Tabs",
  render: () => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection
        title="Variants"
        note="default is a filled track, button highlights the active tab, line underlines it."
        code={`<Tabs defaultValue="profile">
  <TabsList variant="line">
    <TabsTrigger value="profile">Profile</TabsTrigger>
    <TabsTrigger value="security">Security</TabsTrigger>
  </TabsList>
  <TabsContent value="profile">Profile settings.</TabsContent>
</Tabs>`}
      >
        <div className="grid w-full gap-6">
          {VARIANTS.map((variant) => (
            <div key={variant} className="grid gap-1">
              <Text variant="caption">{variant}</Text>
              <div><Demo variant={variant} /></div>
            </div>
          ))}
        </div>
      </StorySection>

      <StorySection title="Sizes" code={`<TabsList size="sm">…</TabsList>`}>
        <div className="grid w-full gap-6">
          {SIZES.map((size) => (
            <div key={size} className="grid gap-1">
              <Text variant="caption">{size}</Text>
              <div><Demo size={size} /></div>
            </div>
          ))}
        </div>
      </StorySection>

      <StorySection title="Sizes · line" code={`<TabsList variant="line" size="sm">…</TabsList>`}>
        <div className="grid w-full gap-6">
          {SIZES.map((size) => (
            <div key={size} className="grid gap-1">
              <Text variant="caption">{size}</Text>
              <div><Demo variant="line" size={size} /></div>
            </div>
          ))}
        </div>
      </StorySection>

      <StorySection title="Shape" note="pill rounds the track and the tabs. Works with default and button variants." code={`<TabsList shape="pill">…</TabsList>`}>
        <div className="grid w-full gap-6">
          <div><Demo shape="pill" /></div>
          <div><Demo variant="button" shape="pill" /></div>
        </div>
      </StorySection>

      <StorySection title="With icons" code={`<TabsTrigger value="profile"><UserRound /> Profile</TabsTrigger>`}>
        <div className="grid w-full gap-6">
          {VARIANTS.map((variant) => (
            <div key={variant}><Demo variant={variant} icons /></div>
          ))}
        </div>
      </StorySection>

      <StorySection
        title="With badge"
        code={`<TabsTrigger value="notifications">
  Notifications <Badge shape="pill" size="sm">3</Badge>
</TabsTrigger>`}
      >
        <Tabs defaultValue="notifications">
          <TabsList variant="line">
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="notifications">
              Notifications <Badge shape="pill" size="sm">3</Badge>
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </StorySection>

      <StorySection title="Disabled">
        <Tabs defaultValue="profile">
          <TabsList>
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="security" disabled>Security</TabsTrigger>
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
          </TabsList>
        </Tabs>
      </StorySection>

      <StorySection title="With content" note="TabsContent renders the panel for the active tab.">
        <div className="w-full max-w-md"><Demo variant="line" content /></div>
      </StorySection>
    </div>
  ),
};
