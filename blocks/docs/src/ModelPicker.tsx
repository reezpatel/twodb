import { useState } from "react";
import { Settings2 } from "lucide-react";
import { BrandIcon, Button, Chip, IconButton } from "@twodb/blocks/atoms";
import { ModelPicker, type ModelGroup } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const efforts = ["low", "medium", "high"];
const groups: ModelGroup[] = [
 { id: "claude", label: "Claude", icon: <BrandIcon brand="claude" colored />, models: [{ id: "claude/opus", label: "claude-opus-4-8", context: "1M", thinks: true, efforts }, { id: "claude/sonnet", label: "claude-sonnet-4-6", context: "1M", thinks: true, efforts }, { id: "claude/haiku", label: "claude-haiku-4-5", context: "200K" }] },
 { id: "openai", label: "OpenAI", icon: <BrandIcon brand="openai" />, models: [{ id: "openai/gpt", label: "gpt-5.2", context: "400K", thinks: true, efforts }, { id: "openai/mini", label: "gpt-5.2-mini", context: "400K" }] },
 { id: "gemini", label: "Gemini", icon: <BrandIcon brand="gemini" colored />, models: [{ id: "gemini/pro", label: "gemini-2.5-pro", context: "1M", thinks: true }, { id: "gemini/flash", label: "gemini-2.5-flash", context: "1M" }] },
];

export function ModelPickerExample() {
 const [model, setModel] = useState("claude/sonnet");
 const [effort, setEffort] = useState("");
 const [open, setOpen] = useState(false);
 const pick = { groups, value: model, onChange: setModel };
 return (
  <AtomShowcase title="Model picker" description="Chooses one of many models of several providers, and how much it thinks." category="compound">
   <AtomSection id="picker-default" title="With thinking"><div className="max-w-md px-4 py-5"><ModelPicker groups={groups} value={model} onChange={(id) => { setModel(id); setEffort(""); }} effort={effort} onEffortChange={setEffort} /></div></AtomSection>
   <AtomSection id="picker-auto" title="As wide as the name"><div className="px-4 py-5"><ModelPicker span="auto" size="sm" groups={groups} value={model} onChange={setModel} /></div></AtomSection>
   <AtomSection id="picker-ghost" title="Ghost" description="Borderless, with the ghost Button hover treatment and no provider icon in the trigger. AI composer uses this variant."><div className="px-4 py-5"><ModelPicker variant="ghost" span="auto" size="sm" groups={groups} value={model} onChange={setModel} /></div></AtomSection>
   <AtomSection id="picker-states" title="Nothing chosen, and disabled"><div className="flex max-w-md flex-col gap-3 px-4 py-5"><ModelPicker groups={groups} value="" onChange={setModel} /><ModelPicker disabled groups={groups} value={model} onChange={setModel} /></div></AtomSection>
   <AtomSection id="picker-trigger" title="Own trigger" count={4} description="Any element that takes the props of a button. A function gets what is chosen.">
    <div className="flex flex-wrap items-center gap-3 px-4 py-5">
     <ModelPicker {...pick}><Button variant="secondary">Change model</Button></ModelPicker>
     <ModelPicker {...pick}><IconButton label="Change model"><Settings2 /></IconButton></ModelPicker>
     <ModelPicker {...pick}>{({ group, model }) => <Chip icon={group?.icon}>{model?.label ?? "Choose a model"}</Chip>}</ModelPicker>
     <Button variant="link" onClick={() => setOpen(true)}>Opened from elsewhere</Button>
     <ModelPicker {...pick} open={open} onOpenChange={setOpen}>{null}</ModelPicker>
    </div>
   </AtomSection>
   <AtomUsage label="Model picker" code={`<ModelPicker\n  groups={[{ id: "claude", label: "Claude", icon: <BrandIcon brand="claude" />, models }]}\n  value={model}\n  onChange={setModel}\n  effort={effort}\n  onEffortChange={setEffort}\n/>\n\n// With a trigger of your own\n<ModelPicker groups={groups} value={model} onChange={setModel}>\n  <Button variant="secondary">Change model</Button>\n</ModelPicker>\n\n// That shows what is chosen\n<ModelPicker groups={groups} value={model} onChange={setModel}>\n  {({ group, model }) => <Chip icon={group?.icon}>{model?.label}</Chip>}\n</ModelPicker>`} />
  </AtomShowcase>
 );
}
