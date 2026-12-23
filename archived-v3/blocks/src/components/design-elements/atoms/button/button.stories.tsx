import type { Meta, StoryObj } from "@storybook/react-vite";
import { ArrowRight, Download, Plus, Settings, Trash2 } from "lucide-react";
import { Button } from "./button";
import { StorySection } from "../../story-section";

const VARIANTS = [
  "primary", "secondary", "ghost", "info", "danger", "success", "warning", "control", "outlineDanger", "outlineWarning",
  "overlay", "light", "soft", "quiet", "outline", "selectedBordered", "selectedHighlight", "selected", "link", "tab", "tabActive", "dashed", "accent", "subtle", "muted",
] as const;
const TEXT_SIZES = ["xs", "field", "compact", "sm", "md", "lg"] as const;
const ICON_SIZES = ["iconSm", "iconMd", "iconLg"] as const;
const CORE = ["primary", "secondary", "ghost", "danger", "success"] as const;

const meta = {
  title: "Design Elements/Atoms/Button",
  component: Button,
  parameters: { layout: "padded" },
  args: { children: "Button", variant: "primary", size: "md", width: "auto", align: "center", disabled: false, loading: false },
  argTypes: {
    variant: { control: "select", options: VARIANTS },
    size: { control: "select", options: [...TEXT_SIZES, ...ICON_SIZES] },
    width: { control: "inline-radio", options: ["auto", "full"] },
    align: { control: "inline-radio", options: ["center", "start"] },
    disabled: { control: "boolean" },
    loading: { control: "boolean" },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One story: use the controls for the playground; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Button",
  render: (args) => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection title="Playground" note="Driven by the controls panel.">
        <Button {...args} />
      </StorySection>

      <StorySection title="Variants" note="Every visual variant at the current size.">
        {VARIANTS.map((variant) => (
          <Button key={variant} variant={variant} size={args.size}>{variant}</Button>
        ))}
      </StorySection>

      <StorySection title="Sizes" note="Text sizes, smallest to largest.">
        {TEXT_SIZES.map((size) => (
          <Button key={size} size={size} variant={args.variant}>{size}</Button>
        ))}
      </StorySection>

      <StorySection title="Selected" note="Two ways to show a selected state: bordered (outline) or highlighted (background fill).">
        <Button variant="outline">Unselected</Button>
        <Button variant="selectedBordered">Bordered</Button>
        <Button variant="selectedHighlight">Highlight</Button>
        <Button variant="selectedBordered"><Plus /> Bordered</Button>
        <Button variant="selectedHighlight"><Plus /> Highlight</Button>
        <Button size="iconMd" variant="selectedBordered" aria-label="Bordered"><Settings /></Button>
        <Button size="iconMd" variant="selectedHighlight" aria-label="Highlight"><Settings /></Button>
      </StorySection>

      <StorySection title="Icon + text" note="A leading icon tightens the start padding; a trailing icon sits after the label.">
        <Button><Plus /> New item</Button>
        <Button variant="secondary"><Download /> Download</Button>
        <Button variant="ghost"><Settings /> Settings</Button>
        <Button variant="danger"><Trash2 /> Delete</Button>
        <Button variant="outline">Continue <ArrowRight /></Button>
        <Button size="sm"><Plus /> Small</Button>
        <Button size="lg"><Plus /> Large</Button>
      </StorySection>

      <StorySection title="Icon only" note="Square buttons. Always provide an aria-label.">
        {ICON_SIZES.map((size) => (
          <Button key={size} size={size} aria-label={`Add (${size})`}><Plus /></Button>
        ))}
        {ICON_SIZES.map((size) => (
          <Button key={`s-${size}`} size={size} variant="secondary" aria-label={`Settings (${size})`}><Settings /></Button>
        ))}
        {ICON_SIZES.map((size) => (
          <Button key={`g-${size}`} size={size} variant="ghost" aria-label={`Settings (${size})`}><Settings /></Button>
        ))}
        <Button size="iconMd" variant="danger" aria-label="Delete"><Trash2 /></Button>
      </StorySection>

      <StorySection title="Loading" note="Shows a spinner, sets aria-busy and disables the button. Icon-only buttons show just the spinner.">
        {CORE.map((variant) => (
          <Button key={variant} variant={variant} loading>{variant}</Button>
        ))}
        <Button variant="secondary" loading>Saving…</Button>
        <Button size="iconMd" variant="secondary" aria-label="Loading" loading><Plus /></Button>
        <Button size="sm" loading>Small</Button>
        <Button size="lg" loading>Large</Button>
      </StorySection>

      <StorySection title="Disabled">
        {CORE.map((variant) => (
          <Button key={variant} variant={variant} disabled>{variant}</Button>
        ))}
        <Button disabled><Plus /> With icon</Button>
        <Button size="iconMd" variant="secondary" aria-label="Disabled" disabled><Settings /></Button>
      </StorySection>

      <StorySection title="Width & alignment">
        <div className="grid w-full max-w-sm gap-2">
          <Button width="full">Full width</Button>
          <Button width="full" variant="secondary" align="start"><Settings /> Full width, start aligned</Button>
        </div>
      </StorySection>
    </div>
  ),
};
