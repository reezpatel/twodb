import type { Meta, StoryObj } from "@storybook/react-vite";
import { Circle, Undo2 } from "lucide-react";
import { ChoiceCard } from "../ui/choice-card/choice-card";
import { FloatingPanel } from "../ui/floating-panel/floating-panel";
import { PaletteTile } from "../ui/palette-tile/palette-tile";
import { SearchInput } from "../ui/search-input/search-input";
import { SectionToggle } from "../ui/section-toggle/section-toggle";
import { ToolButton } from "../ui/tool-button/tool-button";
import { ColorSwatches } from "./color-swatches";
import { ZoomControls } from "./zoom-controls";

const meta = { title: "Blocks/Business/Layer", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const noop = () => {};

export const Tools: Story = {
  render: () => (
    <FloatingPanel shape="pill">
      <ToolButton label="Undo" onClick={noop}>
        <Undo2 />
      </ToolButton>
      <ToolButton label="Circle" active flyout onClick={noop}>
        <Circle />
      </ToolButton>
    </FloatingPanel>
  ),
};
export const Palette: Story = {
  render: () => (
    <div className="grid w-60 grid-cols-3 gap-1">
      <PaletteTile title="Circle" caption="Circle" onClick={noop}>
        <Circle />
      </PaletteTile>
      <PaletteTile title="Circle" caption="Active" active onClick={noop}>
        <Circle />
      </PaletteTile>
    </div>
  ),
};
export const Misc: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-3">
      <SearchInput placeholder="Search icons…" />
      <SectionToggle label="General" onClick={noop} />
      <ColorSwatches value="#fde68a" allowClear onPick={noop} />
      <div role="radiogroup" className="flex gap-2">
        <ChoiceCard title="Diagram" hint="Architecture, ERD" selected />
        <ChoiceCard title="Doc" hint="Markdown" />
      </div>
      <ZoomControls zoom={1} onZoomIn={noop} onZoomOut={noop} onFit={noop} />
      <ZoomControls zoom={1} onZoomIn={noop} onZoomOut={noop} onFit={noop} onReset={noop} canZoomIn={false} />
      <ZoomControls zoom={2.5} onZoomIn={noop} onZoomOut={noop} onFit={noop} onReset={noop} onToggleFullscreen={noop} fullscreen />
    </div>
  ),
};
