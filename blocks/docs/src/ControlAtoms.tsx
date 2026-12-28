import { useState } from "react";
import { Kbd, Progress, RadioGroup, Separator, Skeleton, Slider, Spinner, Stack, ToggleGroup, Scrubber } from "@twodb/blocks/atoms";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";
export { TabsExample } from "./Tabs";

export function KbdExample() {
 return <AtomShowcase title="Kbd" description="Compact keyboard keys for shortcuts and instructions."><AtomSection id="kbd-shortcuts" title="Keyboard shortcuts"><div className="flex flex-wrap items-center gap-2 px-4 py-5"><Kbd>⌘</Kbd><Kbd>K</Kbd><span className="typ-caption">Command menu</span><Separator orientation="vertical" className="mx-2 h-5" /><Kbd>Shift</Kbd><Kbd>Enter</Kbd><span className="typ-caption">Submit</span><Separator orientation="vertical" className="mx-2 h-5" /><Kbd>Esc</Kbd><span className="typ-caption">Close</span></div></AtomSection><AtomSection id="kbd-variants" title="Variants" count={2}><div className="flex flex-wrap items-center gap-6 px-4 py-5"><div className="flex items-center gap-2"><Kbd>⌘</Kbd><Kbd>K</Kbd><span className="typ-caption">Default</span></div><div className="flex items-center gap-2"><Kbd variant="faded">⌘</Kbd><Kbd variant="faded">K</Kbd><span className="typ-caption">Faded background</span></div></div></AtomSection><AtomUsage label="Kbd" code={`<Kbd>⌘</Kbd><Kbd>K</Kbd>\n<Kbd variant="faded">⌘</Kbd><Kbd variant="faded">K</Kbd>`} /></AtomShowcase>;
}

export function ProgressExample() {
 return <AtomShowcase title="Progress" description="A slim segmented track for determinate and indeterminate work."><AtomSection id="progress-value" title="Determinate"><Stack gap="md" className="px-4 py-5"><Progress label="Upload progress" value={64} /><p className="typ-caption">64% uploaded</p></Stack></AtomSection><AtomSection id="progress-tones" title="Status tones" count={4}><Stack gap="md" className="px-4 py-5">{(["neutral", "success", "warning", "danger"] as const).map((tone) => <Stack key={tone} gap="xs"><p className="typ-caption-strong">{tone}</p><Progress label={`${tone} progress`} value={64} tone={tone} /></Stack>)}</Stack></AtomSection><AtomSection id="progress-indeterminate" title="Indeterminate" description="A short segment travels across the track while work has no known duration."><div className="px-4 py-5"><Progress label="Loading workspace" /></div></AtomSection><AtomUsage label="Progress" code={`<Progress label="Upload progress" value={64} />\n<Progress label="Loading workspace" />`} /></AtomShowcase>;
}

export function RadioGroupExample() {
 const [schedule, setSchedule] = useState("daily");
 const options = [{ value: "daily", label: "Daily", description: "Every day" }, { value: "weekly", label: "Weekly", description: "Once a week" }];
 return <AtomShowcase title="Radio group" description="Choose exactly one option from a short, related set."><AtomSection id="radio-default" title="Schedule"><div className="max-w-lg px-4 py-5"><RadioGroup label="Schedule" value={schedule} onValueChange={setSchedule} options={options} /></div></AtomSection><AtomSection id="radio-disabled" title="Disabled"><div className="max-w-lg px-4 py-5"><RadioGroup label="Disabled schedule" value="daily" disabled options={options} /></div></AtomSection><AtomUsage label="Radio group" code={`<RadioGroup\n  label="Schedule"\n  value={value}\n  onValueChange={setValue}\n  options={options}\n/>`} /></AtomShowcase>;
}

export function SeparatorExample() {
 return <AtomShowcase title="Separator" description="A subtle visual division between related content."><AtomSection id="separator-horizontal" title="Horizontal"><div className="px-4 py-5"><p className="typ-body">General settings</p><Separator className="my-4" /><p className="typ-body">Notification settings</p></div></AtomSection><AtomSection id="separator-vertical" title="Vertical"><div className="flex h-8 items-center gap-4 px-4 py-5"><span className="typ-body">Edit</span><Separator orientation="vertical" /><span className="typ-body">Duplicate</span><Separator orientation="vertical" /><span className="typ-body">Archive</span></div></AtomSection><AtomSection id="separator-toolbar" title="In a toolbar"><div className="flex h-10 items-center gap-3 px-4"><span className="typ-caption-strong">Design system</span><Separator orientation="vertical" className="h-5" /><span className="typ-caption">Shared components</span></div></AtomSection><AtomUsage label="Separator" code={`<Separator />\n<Separator orientation="vertical" />`} /></AtomShowcase>;
}

export function SkeletonExample() {
 return <AtomShowcase title="Skeleton" description="A quiet loading placeholder that preserves the shape of upcoming content."><AtomSection id="skeleton-content" title="Content placeholder"><Stack gap="sm" className="max-w-md px-4 py-5"><Skeleton className="h-5 w-2/5" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-4/5" /></Stack></AtomSection><AtomSection id="skeleton-identity" title="Identity placeholder"><div className="flex items-center gap-3 px-4 py-5"><Skeleton className="size-9 rounded-full" /><Stack gap="xs" className="flex-1"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-48 max-w-full" /></Stack></div></AtomSection><AtomUsage label="Skeleton" code={`<Skeleton className="h-4 w-48" />\n<Skeleton className="size-8 rounded-full" />`} /></AtomShowcase>;
}

export function SliderExample() {
 const [value, setValue] = useState(48);
 const [perPage, setPerPage] = useState(30);
 return <AtomShowcase title="Slider" description="Select a numeric value along a continuous range."><AtomSection id="slider-default" title="Opacity"><Stack gap="md" className="px-4 py-5"><Slider label="Opacity" value={value} onValueChange={setValue} /><p className="typ-caption">{value}%</p></Stack></AtomSection><AtomSection id="slider-range" title="Custom range"><div className="px-4 py-5"><Slider label="Results per page" min={10} max={100} step={10} value={perPage} onValueChange={setPerPage} /></div></AtomSection><AtomUsage label="Slider" code={`<Slider label="Opacity" value={value} onValueChange={setValue} min={0} max={100} />`} /></AtomShowcase>;
}

export function SpinnerExample() {
 return <AtomShowcase title="Spinner" description="An immediate, compact indicator for ongoing work."><AtomSection id="spinner-default" title="Default"><div className="flex items-center gap-3 px-4 py-5"><Spinner /><span className="typ-body-muted">Loading components…</span></div></AtomSection><AtomSection id="spinner-label" title="Accessible labels"><div className="flex items-center gap-3 px-4 py-5"><Spinner label="Saving changes" /><span className="typ-caption">The visual spinner has an accessible status label.</span></div></AtomSection><AtomUsage label="Spinner" code={`<Spinner label="Saving changes" />`} /></AtomShowcase>;
}

export function ToggleGroupExample() {
 const [multiple, setMultiple] = useState(["bold", "italic"]);
 const [single, setSingle] = useState(["left"]);
 return <AtomShowcase title="Toggle group" description="A compact group of options that can be switched on or off."><AtomSection id="toggle-multiple" title="Multiple selection"><div className="px-4 py-5"><ToggleGroup label="Text style" multiple value={multiple} onValueChange={setMultiple} options={[{ value: "bold", label: "Bold" }, { value: "italic", label: "Italic" }, { value: "underline", label: "Underline" }]} /></div></AtomSection><AtomSection id="toggle-single" title="Single selection"><div className="px-4 py-5"><ToggleGroup label="Text alignment" value={single} onValueChange={setSingle} options={[{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "right", label: "Right" }]} /></div></AtomSection><AtomUsage label="Toggle group" code={`<ToggleGroup\n  label="Text style"\n  multiple\n  value={value}\n  onValueChange={setValue}\n  options={options}\n/>`} /></AtomShowcase>;
}


export function ScrubberExample() {
 const [opacity, setOpacity] = useState(0.48);
 const [volume, setVolume] = useState(36);
 return <AtomShowcase title="Scrubber" description="Drag across a compact field to change a numeric value, or use the arrow keys."><AtomSection id="scrubber-default" title="Continuous value"><Stack gap="sm" className="max-w-lg px-4 py-5"><Scrubber label="Opacity" value={opacity} onValueChange={setOpacity} /><p className="typ-caption">Value: {opacity.toFixed(2)} · Arrow keys adjust by 0.01.</p></Stack></AtomSection><AtomSection id="scrubber-custom" title="Range, step, and ticks"><div className="max-w-lg px-4 py-5"><Scrubber label="Volume" min={0} max={100} step={5} decimals={0} ticks={4} value={volume} onValueChange={setVolume} /></div></AtomSection><AtomSection id="scrubber-uncontrolled" title="Uncontrolled"><div className="max-w-lg px-4 py-5"><Scrubber label="Scale" defaultValue={1.25} min={0.5} max={2} step={0.05} decimals={2} ticks={3} /></div></AtomSection><AtomSection id="scrubber-disabled" title="Disabled"><div className="max-w-lg px-4 py-5"><Scrubber label="Brightness" defaultValue={0.6} disabled /></div></AtomSection><AtomUsage label="Scrubber" code={`<Scrubber label="Opacity" value={value} onValueChange={setValue} min={0} max={1} step={0.01} decimals={2} />`} /></AtomShowcase>;
}
