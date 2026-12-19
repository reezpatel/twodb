import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChevronDown, Copy, Download, MoreVertical, Pencil, Plus, Settings, Share2, Trash2 } from "lucide-react";
import { MenuButton, type MenuButtonItem } from "./menu-button";
import { StorySection } from "../../story-section";

const ITEMS: MenuButtonItem[] = [
  { id: "edit", label: "Rename", icon: <Pencil /> },
  { id: "copy", label: "Duplicate", icon: <Copy /> },
  { id: "share", label: "Share", icon: <Share2 /> },
  { separator: true },
  { id: "remove", label: "Remove", icon: <Trash2 />, destructive: true },
];

const GROUPED: MenuButtonItem[] = [
  { heading: "File" },
  { id: "download", label: "Download", icon: <Download /> },
  { id: "copy", label: "Duplicate", icon: <Copy /> },
  { separator: true },
  { heading: "Danger zone" },
  { id: "remove", label: "Remove", icon: <Trash2 />, destructive: true },
];

const WITH_DISABLED: MenuButtonItem[] = [
  { id: "edit", label: "Rename", icon: <Pencil /> },
  { id: "share", label: "Share (unavailable)", icon: <Share2 />, disabled: true },
  { id: "remove", label: "Remove", icon: <Trash2 />, destructive: true },
];

const VARIANTS = ["ghost", "secondary", "outline", "primary", "quiet"] as const;

const meta = {
  title: "Design Elements/Atoms/Menu Button",
  component: MenuButton,
  parameters: { layout: "padded" },
  args: { items: ITEMS, variant: "ghost", size: undefined, align: "end", disabled: false, loading: false, "aria-label": "More actions" },
  argTypes: {
    items: { control: false },
    variant: { control: "select", options: VARIANTS },
    size: { control: "select", options: [undefined, "xs", "sm", "md", "iconSm", "iconMd"] },
    align: { control: "inline-radio", options: ["start", "center", "end"] },
    open: { control: "boolean" },
    trigger: { control: "inline-radio", options: ["single", "split"] },
    dropdownIcon: { control: "boolean" },
    menuIcon: { control: false },
    onAction: { control: false },
    disabled: { control: "boolean" },
    loading: { control: "boolean" },
    children: { control: "text" },
    icon: { control: false },
  },
} satisfies Meta<typeof MenuButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Menu Button",
  render: (args) => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection
        title="Playground"
        note="Driven by the controls panel. Set the children control for a labelled button."
        code={`<MenuButton aria-label="More actions" items={items} />`}
      >
        <MenuButton {...args} />
      </StorySection>

      <StorySection
        title="Icon only"
        note="The default: a 'more' button. aria-label names it for screen readers."
        code={`<MenuButton
  aria-label="Actions for muse"
  items={[{ id: "remove", label: "Remove", icon: <Trash2 />, destructive: true, onSelect }]}
/>`}
      >
        <MenuButton items={ITEMS} />
        <MenuButton items={ITEMS} variant="secondary" />
        <MenuButton items={ITEMS} variant="outline" size="iconMd" />
        <MenuButton items={ITEMS} icon={<MoreVertical />} aria-label="Row actions" />
        <MenuButton items={ITEMS} icon={<Settings />} aria-label="Settings" />
      </StorySection>

      <StorySection title="With label" code={`<MenuButton variant="secondary" icon={<Plus />} items={items}>New</MenuButton>`}>
        <MenuButton items={ITEMS} variant="secondary">
          Actions
        </MenuButton>
        <MenuButton items={ITEMS} variant="secondary" icon={<Plus />}>
          New
        </MenuButton>
        <MenuButton items={ITEMS} variant="primary" icon={<ChevronDown />}>
          Options
        </MenuButton>
        <MenuButton items={ITEMS} variant="outline" size="xs">
          Small
        </MenuButton>
      </StorySection>

      <StorySection
        title="Open dropdown"
        note="A single trigger can include a right-side chevron. The separate split trigger keeps its menu action on the right."
        code={false}
      >
        <div className="flex min-h-64 w-full items-start gap-8">
          <MenuButton items={ITEMS} variant="secondary" dropdownIcon open>
            Actions
          </MenuButton>
          <MenuButton items={ITEMS} variant="secondary" trigger="split" open aria-label="Open actions menu">
            Actions
          </MenuButton>
        </div>
      </StorySection>

      <StorySection title="Variants">
        {VARIANTS.map((variant) => (
          <MenuButton key={variant} items={ITEMS} variant={variant}>
            {variant}
          </MenuButton>
        ))}
      </StorySection>

      <StorySection
        title="Headings & separators"
        note="Use { heading } and { separator: true } entries to group actions."
        code={`items={[{ heading: "File" }, { id: "download", label: "Download" }, { separator: true }, …]}`}
      >
        <MenuButton items={GROUPED} variant="secondary">
          Grouped
        </MenuButton>
      </StorySection>

      <StorySection title="Disabled & destructive" note="Individual actions can be disabled or destructive; the whole button can be disabled too.">
        <MenuButton items={WITH_DISABLED} variant="secondary">
          Some disabled
        </MenuButton>
        <MenuButton items={ITEMS} variant="secondary" disabled>
          Disabled
        </MenuButton>
        <MenuButton items={ITEMS} disabled />
      </StorySection>

      <StorySection title="Alignment" note="align sets which edge of the button the menu lines up with.">
        <MenuButton items={ITEMS} variant="secondary" align="start">
          Start
        </MenuButton>
        <MenuButton items={ITEMS} variant="secondary" align="center">
          Center
        </MenuButton>
        <MenuButton items={ITEMS} variant="secondary" align="end">
          End
        </MenuButton>
      </StorySection>
    </div>
  ),
};
