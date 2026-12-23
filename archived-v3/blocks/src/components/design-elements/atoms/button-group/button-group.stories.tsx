import type { Meta, StoryObj } from "@storybook/react-vite";
import { AlignCenter, AlignLeft, AlignRight, ChevronDown, Download, LayoutGrid, List, Plus, Settings } from "lucide-react";
import { Button } from "../button/button";
import { StorySection } from "../../story-section";
import { ButtonGroup } from "./button-group";

const meta = {
  title: "Design Elements/Atoms/Button Group",
  component: ButtonGroup,
  parameters: { layout: "padded" },
  args: { orientation: "horizontal", width: "auto", size: "sm" },
  argTypes: {
    orientation: { control: "inline-radio", options: ["horizontal", "vertical"] },
    width: { control: "inline-radio", options: ["auto", "full"] },
    size: { control: "inline-radio", options: ["sm"] },
  },
} satisfies Meta<typeof ButtonGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One story: playground uses the controls; the sections show content types, variants, sizes and states. */
export const Overview: Story = {
  name: "Button Group",
  render: (args) => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection title="Playground" note="Driven by the controls panel. Set width to full to stretch the group across its container.">
        <div className="w-full">
          <ButtonGroup {...args}>
            <Button variant="secondary">Day</Button>
            <Button variant="secondary">Week</Button>
            <Button variant="secondary">Month</Button>
          </ButtonGroup>
        </div>
      </StorySection>

      <StorySection title="Text only">
        <ButtonGroup>
          <Button variant="secondary">Day</Button>
          <Button variant="secondary">Week</Button>
          <Button variant="secondary">Month</Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="outline">Cancel</Button>
          <Button variant="primary">Save</Button>
        </ButtonGroup>
      </StorySection>

      <StorySection title="Icon + text">
        <ButtonGroup>
          <Button variant="secondary">
            <Plus /> New
          </Button>
          <Button variant="secondary">
            <Download /> Export
          </Button>
          <Button variant="secondary">
            <Settings /> Settings
          </Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="primary">
            <Download /> Download
          </Button>
          <Button variant="primary" size="iconMd" aria-label="More options">
            <ChevronDown />
          </Button>
        </ButtonGroup>
      </StorySection>

      <StorySection title="Icon only">
        <ButtonGroup>
          <Button variant="secondary" size="iconMd" aria-label="Align left">
            <AlignLeft />
          </Button>
          <Button variant="secondary" size="iconMd" aria-label="Align center">
            <AlignCenter />
          </Button>
          <Button variant="secondary" size="iconMd" aria-label="Align right">
            <AlignRight />
          </Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="outline" size="iconMd" aria-label="Grid view">
            <LayoutGrid />
          </Button>
          <Button variant="outline" size="iconMd" aria-label="List view">
            <List />
          </Button>
        </ButtonGroup>
      </StorySection>

      <StorySection title="Sizes">
        <ButtonGroup>
          <Button variant="secondary" size="sm">
            Small
          </Button>
          <Button variant="secondary" size="sm">
            Group
          </Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="secondary" size="md">
            Medium
          </Button>
          <Button variant="secondary" size="md">
            Group
          </Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="secondary" size="lg">
            Large
          </Button>
          <Button variant="secondary" size="lg">
            Group
          </Button>
        </ButtonGroup>
      </StorySection>

      <StorySection title="States" note="Selected, loading and disabled members.">
        <ButtonGroup>
          <Button variant="selectedBordered">Bordered</Button>
          <Button variant="outline">Default</Button>
          <Button variant="outline" disabled>
            Disabled
          </Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="selectedHighlight">Highlight</Button>
          <Button variant="outline">Default</Button>
          <Button variant="outline" disabled>
            Disabled
          </Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="secondary" loading>
            Saving
          </Button>
          <Button variant="secondary">Cancel</Button>
        </ButtonGroup>
      </StorySection>

      <StorySection title="Vertical">
        <ButtonGroup orientation="vertical">
          <Button variant="secondary">
            <Plus /> Add
          </Button>
          <Button variant="secondary">
            <Download /> Export
          </Button>
          <Button variant="secondary">
            <Settings /> Settings
          </Button>
        </ButtonGroup>
        <ButtonGroup orientation="vertical">
          <Button variant="outline" size="iconMd" aria-label="Add">
            <Plus />
          </Button>
          <Button variant="outline" size="iconMd" aria-label="Settings">
            <Settings />
          </Button>
        </ButtonGroup>
      </StorySection>

      <StorySection title="Full width" note='width="full" stretches the group to its container and shares the width equally between buttons.'>
        <div className="grid w-full max-w-xl gap-4">
          <ButtonGroup width="full">
            <Button variant="secondary">Day</Button>
            <Button variant="secondary">Week</Button>
            <Button variant="secondary">Month</Button>
          </ButtonGroup>
          <ButtonGroup width="full">
            <Button variant="secondary">
              <Plus /> New
            </Button>
            <Button variant="secondary">
              <Download /> Export
            </Button>
            <Button variant="secondary">
              <Settings /> Settings
            </Button>
          </ButtonGroup>
          <ButtonGroup width="full">
            <Button variant="outline" size="iconMd" aria-label="Align left">
              <AlignLeft />
            </Button>
            <Button variant="outline" size="iconMd" aria-label="Align center">
              <AlignCenter />
            </Button>
            <Button variant="outline" size="iconMd" aria-label="Align right">
              <AlignRight />
            </Button>
          </ButtonGroup>
          <ButtonGroup width="full">
            <Button variant="outline">Cancel</Button>
            <Button variant="primary">Save</Button>
          </ButtonGroup>
        </div>
      </StorySection>
    </div>
  ),
};
