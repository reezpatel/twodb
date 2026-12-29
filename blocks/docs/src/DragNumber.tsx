import { useState } from "react";
import { Button, Stack } from "@twodb/blocks/atoms";
import { DragNumber } from "@twodb/blocks/elements";
import { RotateCcw } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function DragNumberExample() {
 const [percent, setPercent] = useState(18);
 const [temperature, setTemperature] = useState(21.5);
 return <AtomShowcase category="elements" title="Drag number" description="A numeric tape you can drag or flick. Passed ticks fill in and the selected value settles onto a step.">
  <AtomSection id="drag-number-controlled" title="Controlled value" description="Drag left or right. A quick flick carries the tape before it settles. With the tape focused, use Arrow keys for one step, Shift + Arrow for ten, or Home and End for the limits.">
   <div className="grid gap-5 px-4 py-5 md:grid-cols-[minmax(0,24rem)_1fr] md:items-center">
    <DragNumber label="Percentage" value={percent} onValueChange={setPercent} min={0} max={30} labels={[15, 18, 20]} formatValue={(value) => `${value}%`} />
    <Stack gap="sm"><p className="typ-body-muted">The component owns no checkout, currency, or payment logic. It only reports a number.</p><Stack direction="row" gap="xs" wrap>{[15, 18, 20].map((value) => <Button key={value} size="sm" variant={percent === value ? "selected" : "outline"} onClick={() => setPercent(value)}>{value}%</Button>)}<Button variant="ghost" size="sm" onClick={() => setPercent(18)}><RotateCcw />Reset</Button></Stack><p className="typ-code">onValueChange({percent})</p></Stack>
   </div>
  </AtomSection>
  <AtomSection id="drag-number-decimals" title="Fractional steps" description="A different range, tick spacing, and value formatter. The keyboard still moves by the same numeric step as the tape.">
   <div className="grid gap-5 px-4 py-5 md:grid-cols-2">
    <div><DragNumber label="Temperature" value={temperature} onValueChange={setTemperature} min={16} max={28} step={0.5} spacing={20} labels={[18, 20, 22, 24, 26]} formatValue={(value) => `${value.toFixed(1)}°`} /><p className="typ-hint mt-2 text-center">{temperature.toFixed(1)} degrees · step 0.5</p></div>
    <div><DragNumber label="Volume" defaultValue={6} min={0} max={10} labels={[2, 4, 6, 8]} spacing={24} /><p className="typ-hint mt-2 text-center">Uncontrolled value · step 1</p></div>
   </div>
  </AtomSection>
  <AtomSection id="drag-number-disabled" title="Disabled" description="The slider is removed from the tab order and does not respond to pointer or keyboard input."><div className="max-w-md px-4 py-5"><DragNumber label="Disabled percentage" value={18} min={0} max={30} labels={[15, 18, 20]} formatValue={(value) => `${value}%`} disabled /></div></AtomSection>
  <AtomUsage label="DragNumber" code={`import { DragNumber } from "@twodb/blocks/elements";\n\nconst [value, setValue] = useState(18);\n\n<DragNumber\n  label="Percentage"\n  value={value}\n  onValueChange={setValue}\n  min={0}\n  max={30}\n  step={1}\n  labels={[15, 18, 20]}\n  formatValue={(value) => \`\${value}%\`}\n/>`} />
 </AtomShowcase>;
}

