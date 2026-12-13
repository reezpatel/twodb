import type { Meta, StoryObj } from "@storybook/react-vite";
import { Cloud, Database, HardDrive, Server } from "lucide-react";
import * as React from "react";
import { Select, type SelectItems } from "./select";
import { Label } from "../../../ui/form/label";
import { Text } from "../../../ui/text/text";
import { StorySection } from "../../story-section";

const SIZES = ["sm", "compact", "md", "lg"] as const;
const SPANS = ["xs", "sm", "md", "lg", "full"] as const;

const SECURITY: SelectItems = [
  { value: "465", label: "TLS · port 465" },
  { value: "587", label: "STARTTLS · port 587" },
  { value: "25", label: "None · port 25" },
];

const STORAGE: SelectItems = [
  { value: "local", label: "Local disk", icon: <HardDrive />, description: "Stored on this machine" },
  { value: "s3", label: "Amazon S3", icon: <Cloud />, description: "Object storage" },
  { value: "pg", label: "Postgres", icon: <Database />, description: "Large objects" },
  { value: "nfs", label: "NFS share", icon: <Server />, disabled: true },
];

const MODELS: SelectItems = [
  { label: "Anthropic", options: [{ value: "sonnet", label: "Claude Sonnet" }, { value: "haiku", label: "Claude Haiku" }] },
  { label: "OpenAI", options: [{ value: "gpt4o", label: "GPT-4o" }, { value: "mini", label: "GPT-4o mini" }] },
];

const COUNTRIES: SelectItems = ["Australia", "Brazil", "Canada", "France", "Germany", "India", "Japan", "Mexico", "Norway", "Spain", "United Kingdom", "United States"].map((c) => ({ value: c.toLowerCase(), label: c }));

const meta = {
  title: "Design Elements/Atoms/Select",
  component: Select,
  parameters: { layout: "padded" },
  args: { options: SECURITY, size: "md", span: "lg", placeholder: "Select…", disabled: false, searchable: false },
  argTypes: {
    options: { control: false },
    size: { control: "inline-radio", options: SIZES },
    span: { control: "select", options: [...SPANS, "auto"] },
    contentWidth: { control: "inline-radio", options: ["trigger", "auto"] },
    searchable: { control: "boolean" },
    disabled: { control: "boolean" },
  },
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Select",
  render: (args) => {
    const [controlled, setControlled] = React.useState("s3");
    return (
      <div className="grid gap-10 bg-paper p-6 text-ink">
        <StorySection align="end" title="Playground" note="Driven by the controls panel." code={`<Select options={options} placeholder="Select…" />`}>
          <Select {...args} />
        </StorySection>

        <StorySection align="end" title="Sizes">
          {SIZES.map((size) => (
            <div key={size} className="grid w-48 gap-1">
              <Text variant="caption">{size}</Text>
              <Select size={size} options={SECURITY} defaultValue="465" />
            </div>
          ))}
        </StorySection>

        <StorySection align="end" title="Widths" note="span sets a fixed width; auto sizes to content.">
          {SPANS.map((span) => (
            <div key={span} className="grid gap-1">
              <Text variant="caption">{span}</Text>
              <Select span={span} options={SECURITY} placeholder="Select…" />
            </div>
          ))}
          <div className="grid gap-1">
            <Text variant="caption">auto</Text>
            <Select span="auto" options={SECURITY} defaultValue="465" />
          </div>
        </StorySection>

        <StorySection align="end" title="Icons & descriptions" note="Options can carry an icon and a description. Disabled options are skipped.">
          <Select span="lg" options={STORAGE} defaultValue="local" />
        </StorySection>

        <StorySection align="end" title="Groups">
          <Select span="md" options={MODELS} placeholder="Choose a model…" />
        </StorySection>

        <StorySection align="end" title="Searchable" note="searchable adds a filter input with keyboard navigation (↑ ↓ Enter).">
          <Select span="md" searchable options={COUNTRIES} placeholder="Choose a country…" searchPlaceholder="Search countries…" />
        </StorySection>

        <StorySection
          align="end"
          title="Controlled"
          code={`const [value, setValue] = useState("s3");\n\n<Select options={options} value={value} onValueChange={setValue} />`}
        >
          <Select span="md" options={STORAGE} value={controlled} onValueChange={setControlled} />
          <Text variant="mono">value: {controlled}</Text>
        </StorySection>

        <StorySection align="end" title="With label & helper text">
          <div className="grid w-72 gap-2">
            <Label htmlFor="sel-security">Security</Label>
            <Select id="sel-security" options={SECURITY} defaultValue="465" />
            <Text variant="caption">Used when connecting to the mail server.</Text>
          </div>
          <div className="grid w-72 gap-2">
            <Label htmlFor="sel-region">Region</Label>
            <Select id="sel-region" aria-invalid options={[{ value: "eu", label: "EU" }, { value: "us", label: "US" }]} placeholder="Select a region…" />
            <Text variant="danger">Choose a region.</Text>
          </div>
        </StorySection>

        <StorySection align="end" title="States">
          <Select span="md" options={SECURITY} placeholder="Placeholder" />
          <Select span="md" options={SECURITY} defaultValue="587" />
          <Select span="md" options={SECURITY} defaultValue="465" disabled />
          <Select span="md" options={SECURITY} aria-invalid placeholder="Invalid" />
        </StorySection>
      </div>
    );
  },
};
