import type { Meta, StoryObj } from "@storybook/react-vite";
import { Orb, VARIANTS, type OrbState } from "./thinking-orb";
import { Text } from "../../../ui/text/text";
import { StorySection } from "../../story-section";

const STATES = Object.keys(VARIANTS) as OrbState[];
const ALL_VARIANTS = [...new Set(Object.values(VARIANTS).flatMap((v) => v as readonly string[]))];
const SIZES = [16, 20, 32, 48, 64, 96] as const;
const COLORS = [
  ["text-ink", "ink"],
  ["text-ink-muted", "ink-muted"],
  ["text-ion-deep", "ion-deep"],
  ["text-success", "success"],
  ["text-warning", "warning"],
  ["text-destructive", "destructive"],
] as const;

const meta = {
  title: "Design Elements/Atoms/Thinking Orb",
  component: Orb,
  parameters: { layout: "padded" },
  args: { state: "reasoning", variant: "default", size: 96, speed: 1, paused: false, label: "Reasoning", density: 1, dotSize: 1, tilt: 20, className: "text-ink" },
  argTypes: {
    state: { control: "select", options: STATES },
    variant: { control: "select", options: ALL_VARIANTS, description: "Must belong to the selected state; otherwise the default look is used." },
    size: { control: { type: "range", min: 12, max: 160, step: 4 } },
    speed: { control: { type: "range", min: 0.25, max: 3, step: 0.25 } },
    density: { control: { type: "range", min: 0.25, max: 2, step: 0.25 } },
    dotSize: { control: { type: "range", min: 0.5, max: 2, step: 0.25 } },
    tilt: { control: { type: "range", min: 0, max: 90, step: 5 } },
    paused: { control: "boolean" },
    className: { control: "select", options: COLORS.map(([c]) => c) },
    shape: { control: false },
    render: { control: false },
  },
} satisfies Meta<typeof Orb>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Thinking Orb",
  render: (args) => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection title="Playground" note="Driven by the controls panel." code={`<Orb state="reasoning" size={96} label="Reasoning" />`}>
        <Orb {...(args as object)} />
      </StorySection>

      <StorySection title="States" note="One state per thing an agent does. Each draws its default look.">
        {STATES.map((state) => (
          <div key={state} className="grid justify-items-center gap-2">
            <Orb state={state} size={48} label={state} className="text-ink" />
            <Text variant="caption">{state}</Text>
          </div>
        ))}
      </StorySection>

      <StorySection title="Variants" note="States with alternate looks. default is the first in each list.">
        {STATES.filter((s) => VARIANTS[s].length > 1).flatMap((state) =>
          (VARIANTS[state] as readonly string[]).map((variant) => (
            <div key={`${state}-${variant}`} className="grid justify-items-center gap-2">
              <Orb {...({ state, variant, size: 48, label: `${state} ${variant}`, className: "text-ink" } as object)} />
              <Text variant="caption">{state}</Text>
              <Text variant="tiny">{variant}</Text>
            </div>
          )),
        )}
      </StorySection>

      <StorySection title="Sizes" note="Every orb is tuned to read at 20px.">
        {SIZES.map((size) => (
          <div key={size} className="grid justify-items-center gap-2">
            <Orb state="working" size={size} label="Working" className="text-ink" />
            <Text variant="caption">{size}px</Text>
          </div>
        ))}
      </StorySection>

      <StorySection title="Colors" note="The orb draws in currentColor, so any text color tints it.">
        {COLORS.map(([cls, name]) => (
          <div key={name} className="grid justify-items-center gap-2">
            <Orb state="reasoning" size={48} label={name} className={cls} />
            <Text variant="caption">{name}</Text>
          </div>
        ))}
      </StorySection>

      <StorySection title="Speed">
        {[0.5, 1, 2].map((speed) => (
          <div key={speed} className="grid justify-items-center gap-2">
            <Orb state="searching" size={48} speed={speed} label={`Speed ${speed}`} className="text-ink" />
            <Text variant="caption">{speed}×</Text>
          </div>
        ))}
      </StorySection>

      <StorySection title="Paused" note="paused holds the orb on its current frame.">
        <Orb state="retrying" size={48} paused label="Paused" className="text-ink" />
      </StorySection>

      <StorySection title="Inline with text" note="At 16px it sits in a line of text, like the chat progress row.">
        <div className="flex items-center gap-2">
          <Orb state="compacting" size={16} className="shrink-0 text-ink" />
          <Text variant="muted">Compacting conversation…</Text>
        </div>
      </StorySection>
    </div>
  ),
};
