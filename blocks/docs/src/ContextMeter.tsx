import { useState } from "react";
import { Button, Scrubber, Stack } from "@twodb/blocks/atoms";
import { ContextMeter, type ContextBreakdownItem } from "@twodb/blocks/elements";
import { RotateCcw } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const breakdown: ContextBreakdownItem[] = [
 { label: "System instructions", tokens: 4200 },
 { label: "Conversation history", tokens: 11600 },
 { label: "Tool definitions", tokens: 6700 },
 { label: "Files and memories", tokens: 17300 },
];

export function ContextMeterExample() {
 const [used, setUsed] = useState(39800);
 const limit = 100000;
 return <AtomShowcase category="elements" title="Context meter" description="A compact view of an agent’s context window, with an optional account of what is filling it.">
  <AtomSection id="context-meter-live" title="Live usage" description="Adjust usage to see the ring change colour at the warning and danger thresholds. Hover or click the meter for its breakdown; Enter or Space opens it from the keyboard.">
   <div className="grid gap-5 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,24rem)] lg:items-center">
    <div className="flex min-h-28 flex-col items-center justify-center gap-3 rounded-lg border border-outline bg-elevation-3 p-5">
     <ContextMeter used={used} limit={limit} breakdown={breakdown} placement="top-center" />
     <p className="typ-caption">{used.toLocaleString()} of {limit.toLocaleString()} tokens · {Math.round(used / limit * 100)}% used</p>
    </div>
    <Stack gap="sm">
     <Scrubber label="Used" value={used} onValueChange={setUsed} min={0} max={limit} step={100} decimals={0} ticks={9} />
     <Stack direction="row" gap="xs" wrap>
      {[42000, 82000, 97000, 110000].map((value) => <Button key={value} size="sm" variant={used === value ? "selected" : "outline"} onClick={() => setUsed(value)}>{Math.round(value / limit * 100)}%</Button>)}
      <Button size="sm" variant="ghost" onClick={() => setUsed(39800)}><RotateCcw /> Reset</Button>
     </Stack>
    </Stack>
   </div>
  </AtomSection>
  <AtomSection id="context-meter-thresholds" title="Thresholds" count={3} description="The ring’s geometry stays constant; only its hue communicates increasing pressure on the context window.">
   <div className="grid gap-3 px-4 py-5 sm:grid-cols-3">
    {([["Normal", 64000], ["Warning", 84000], ["Danger", 97000]] as const).map(([label, tokens]) => <div key={label} className="flex items-center justify-between gap-3 rounded-lg border border-outline bg-elevation-3 px-4 py-4"><span className="typ-body">{label}</span><ContextMeter used={tokens} limit={100000} breakdown={breakdown} /></div>)}
   </div>
  </AtomSection>
  <AtomSection id="context-meter-read-only" title="Without a breakdown" description="A read-only meter when its token allocation is not available. Values above the limit fill the ring without displaying more than 100%.">
   <div className="flex flex-wrap items-center gap-5 px-4 py-5">
    <ContextMeter used={1800} limit={32000} />
    <ContextMeter used={125000} limit={1000000} />
    <ContextMeter used={110000} limit={100000} />
   </div>
  </AtomSection>
  <AtomSection id="context-meter-done" title="Completion ring" description="The same ring geometry as a compact completion control. No separate checkbox or percentage is shown.">
   <div className="flex flex-wrap items-center gap-5 px-4 py-5">
    <ContextMeter variant="done" used={used >= limit ? 1 : 0} limit={1} label="Done: Review the design" unitLabel="complete" onDoneChange={(done) => setUsed(done ? limit : 0)} />
    <span className="typ-body">{used >= limit ? "Completed" : "Open"}</span>
   </div>
  </AtomSection>
  <AtomUsage label="ContextMeter" code={`<ContextMeter\n  used={39800}\n  limit={100000}\n  breakdown={[\n    { label: "System instructions", tokens: 4200 },\n    { label: "Conversation history", tokens: 11600 },\n    { label: "Tool definitions", tokens: 6700 },\n    { label: "Files and memories", tokens: 17300 },\n  ]}\n  warningAt={0.8}\n  dangerAt={0.95}\n/>\n\n<ContextMeter variant="done" used={done ? 1 : 0} limit={1} onDoneChange={setDone} label="Done: Review the design" />`} />
 </AtomShowcase>;
}
