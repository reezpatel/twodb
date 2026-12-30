import { useState } from "react";
import { Button, Slider, Stack } from "@twodb/blocks/atoms";
import { SloshGauge } from "@twodb/blocks/elements";
import { Droplets, RotateCcw, Volume2 } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function SloshGaugeExample() {
 const [level, setLevel] = useState(60);
 const [viscosity, setViscosity] = useState(0.35);
 const [tilt, setTilt] = useState(0.3);
 const [splash, setSplash] = useState(0.2);
 const [changed, setChanged] = useState(60);
 const update = (value: number) => { setLevel(value); setChanged(value); };
 const reset = () => { setLevel(60); setChanged(60); setViscosity(0.35); setTilt(0.3); setSplash(0.2); };
 return <AtomShowcase category="elements" title="Slosh gauge" description="A liquid level with spring-driven waves. Press or drag vertically, or use the keyboard, to change the level.">
  <AtomSection id="slosh-gauge-interactive" title="Interactive liquid" description="Press anywhere in the tank or drag its surface. Arrow keys change the level by two, Shift + Arrow by ten; Page Up and Page Down move by ten. Home and End empty or fill the tank. Escape cancels an active drag.">
   <div className="grid gap-6 px-4 py-6 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:justify-center">
    <div className="mx-auto flex items-end gap-4">
     <SloshGauge value={level} onChange={update} interactive ariaLabel="Volume" width={112} height={240} radius={24} ticks={5} viscosity={viscosity} tilt={tilt} splash={splash} />
     <div><Volume2 className="mb-2 size-5 text-ion-deep" /><p className="typ-heading-5 tabular-nums">{level}%</p><p className="typ-hint mt-1">Last change: {changed}%</p></div>
    </div>
    <Stack gap="md" className="min-w-0 lg:max-w-md">
     <Stack direction="row" gap="xs" wrap>{[0, 25, 50, 75, 100].map((value) => <Button key={value} variant={level === value ? "selected" : "outline"} size="sm" onClick={() => update(value)}>{value}%</Button>)}<Button variant="ghost" size="sm" onClick={reset}><RotateCcw />Reset</Button></Stack>
     <Slider label="Viscosity" min={0} max={1} step={0.05} value={[viscosity]} onValueChange={([next = 0]) => setViscosity(next)} />
     <Slider label="Surface tilt" min={0} max={1} step={0.05} value={[tilt]} onValueChange={([next = 0]) => setTilt(next)} />
     <Slider label="Splash" min={0} max={1} step={0.05} value={[splash]} onValueChange={([next = 0]) => setSplash(next)} />
    </Stack>
   </div>
  </AtomSection>
  <AtomSection id="slosh-gauge-readonly" title="Meters and appearance" count={3} description="Without interactive, the tank is an accessible meter. Controlled changes still animate, including while disabled. The liquid and glass colors accept hex values.">
   <div className="flex flex-wrap items-end justify-center gap-6 px-4 py-6">
    <div className="text-center"><SloshGauge value={72} ariaLabel="Storage used" unit=" GB" width={100} height={200} radius={20} ticks={4} liquidColor="#566d89" glassColor="#1d1d20" /><p className="typ-caption mt-3">Read-only meter</p></div>
    <div className="text-center"><SloshGauge value={45} ariaLabel="Custom liquid level" width={100} height={200} radius={20} ticks={0} liquidColor="#2b6742" glassColor="#eeeeef" /><p className="typ-caption mt-3">Custom color, no scale</p></div>
    <div className="text-center"><SloshGauge value={80} ariaLabel="Disabled liquid level" width={100} height={200} radius={20} disabled interactive /><p className="typ-caption mt-3">Disabled</p></div>
   </div>
  </AtomSection>
  <AtomSection id="slosh-gauge-flat" title="Immediate and flat" description="Zero viscosity removes spring motion. Zero tilt keeps the surface level. Reduced-motion preferences always settle the liquid immediately.">
   <div className="flex flex-wrap items-center justify-center gap-6 px-4 py-6"><SloshGauge defaultValue={40} interactive ariaLabel="Immediate level" width={96} height={160} viscosity={0} tilt={0} /><div className="max-w-sm"><Droplets className="size-5 text-info" /><p className="typ-body-bold mt-2">Uncontrolled level</p><p className="typ-body-muted mt-1">Drag this tank or use Arrow keys. It maintains its own value with no application state.</p></div></div>
  </AtomSection>
  <AtomUsage label="SloshGauge" code={`import { SloshGauge } from "@twodb/blocks/elements";\n\nconst [level, setLevel] = useState(60);\n\n<SloshGauge\n  value={level}\n  onValueChange={setLevel}\n  interactive\n  showValue\n  liquidColor="#566d89"\n  glassColor="#1d1d20"\n  width={112}\n  height={220}\n  radius={24}\n  ticks={5}\n  viscosity={0.35}\n  tilt={0.3}\n  splash={0.2}\n  unit="%"\n  ariaLabel="Volume"\n/>`} />
 </AtomShowcase>;
}
