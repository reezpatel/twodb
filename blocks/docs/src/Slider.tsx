import { useState } from "react";
import { Slider, Stack } from "@twodb/blocks/atoms";
import { Sun, Volume1, Volume2 } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function SliderExample() {
  const [opacity, setOpacity] = useState([48]);
  const [price, setPrice] = useState([240, 680]);
  const [overlap, setOverlap] = useState([50, 50]);
  const [volume, setVolume] = useState([64]);
  const [balance, setBalance] = useState([-24]);
  return <AtomShowcase title="Slider" description="Expressive continuous values and ranges, with tall handles, segmented tracks, icons, and tooltips.">
    <AtomSection id="slider-default" title="Continuous value" description="Press or drag the track, or focus the handle and use the arrow keys. A step of zero is continuous; positive steps snap and draw ticks.">
      <Stack gap="md" className="px-4 py-5">
        <Slider label="Opacity" value={opacity} onValueChange={setOpacity} step={0} showTooltip formatLabel={(value) => `${Math.round(value)}%`} />
        <p className="typ-caption">{Math.round(opacity[0]!)}%</p>
      </Stack>
    </AtomSection>
    <AtomSection id="slider-sizes" title="Expressive sizes" count={3} description="Compact 6px, 8px, and 12px tracks retain touch-friendly interaction areas.">
      <Stack gap="lg" className="px-4 py-5">{(["sm", "default", "md"] as const).map((size, index) => <Stack key={size} gap="xs"><p className="typ-caption-strong">{size}</p><Slider label={`${size} slider`} size={size} defaultValue={[20 + index * 15]} step={0} /></Stack>)}</Stack>
    </AtomSection>
    <AtomSection id="slider-range" title="Range and minimum separation" description="Two thumbs select an inclusive range. They cannot cross or come closer than the specified separation.">
      <Stack gap="lg" className="px-4 py-5"><Stack gap="md"><Slider label="Price" value={price} onValueChange={setPrice} min={0} max={1000} step={20} minSeparation={100} showTooltip formatLabel={(value) => `$${value}`} /><p className="typ-caption">${price[0]!}–${price[1]!} · at least $100 apart</p></Stack><Stack gap="md"><Slider label="Coincident range" value={overlap} onValueChange={setOverlap} /><p className="typ-caption">Overlapping thumbs: {overlap[0]}–{overlap[1]}. Drag in either direction to separate them.</p></Stack></Stack>
    </AtomSection>
    <AtomSection id="slider-icons" title="Icons and tooltips" description="Icons use a second clipped layer so they stay legible across the active and inactive segments.">
      <div className="px-4 py-5"><Slider label="Volume" size="md" value={volume} onValueChange={setVolume} startIcon={<Volume1 />} endIcon={<Volume2 />} showTooltip formatLabel={(value) => `${value}%`} /></div>
    </AtomSection>
    <AtomSection id="slider-centered" title="Centered" description="With one thumb, fill grows in either direction from the range midpoint.">
      <Stack gap="md" className="px-4 py-5"><Slider label="Left and right balance" value={balance} onValueChange={setBalance} min={-100} max={100} step={0} centered startIcon={<Volume1 />} endIcon={<Volume2 />} showTooltip /><p className="typ-caption">{balance[0]! < 0 ? "Left" : "Right"} {Math.abs(balance[0]!)}%</p></Stack>
    </AtomSection>
    <AtomSection id="slider-uncontrolled" title="Uncontrolled and disabled"><Stack gap="lg" className="px-4 py-5"><Slider label="Brightness" defaultValue={[72]} step={0} startIcon={<Sun />} showTooltip /><Slider label="Disabled volume" defaultValue={[36]} disabled /></Stack></AtomSection>
    <AtomUsage label="Slider" code={`import { Slider } from "@twodb/blocks/atoms";

const [opacity, setOpacity] = useState([48]);
const [price, setPrice] = useState([240, 680]);

<Slider
  label="Opacity"
  value={opacity}
  onValueChange={setOpacity}
  step={0}
  showTooltip
  formatLabel={(value) => \`\${Math.round(value)}%\`}
/>

<Slider
  label="Price"
  value={price}
  onValueChange={setPrice}
  min={0}
  max={1000}
  step={20}
  minSeparation={100}
/>

<Slider
  label="Volume"
  size="md"
  defaultValue={[64]}
  startIcon={<Volume1 />}
  endIcon={<Volume2 />}
/>

<Slider label="Balance" defaultValue={[0]} min={-100} max={100} centered />`} />
  </AtomShowcase>;
}
