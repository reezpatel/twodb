import { useState } from "react";
import { MultiSelect } from "@twodb/blocks/elements";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const members = [
 { value: "ada", label: "Ada Lovelace", description: "Product design" },
 { value: "grace", label: "Grace Hopper", description: "Engineering" },
 { value: "alan", label: "Alan Turing", description: "Research" },
 { value: "katherine", label: "Katherine Johnson", description: "Operations" },
];
const projectOptions = [
 { label: "Projects", options: [{ value: "blocks", label: "Blocks" }, { value: "console", label: "Console" }, { value: "layers", label: "Layers" }] },
 { label: "Programs", options: [{ value: "research", label: "Research" }, { value: "release", label: "Release" }, { value: "support", label: "Support" }] },
];

export function MultiSelectExample() {
 const [people, setPeople] = useState(["ada", "grace"]);
 const [projects, setProjects] = useState<string[]>([]);
 const [tags, setTags] = useState(["design"]);
 const [availableTags, setAvailableTags] = useState(["design", "frontend", "documentation", "accessibility", "components", "research"]);
 const toggle = (selected: string[], setSelected: (values: string[]) => void) => (value: string, on: boolean) => setSelected(on ? [...selected, value] : selected.filter((item) => item !== value));
 return (
  <AtomShowcase category="elements" title="Multi select" description="Select several options from a field built on the Select atom.">
   <AtomSection id="multi-select-default" title="Selected values" description="Selected options become removable chips. Backspace on the field removes the last one."><div className="max-w-lg px-4 py-5"><MultiSelect label="Assign members" options={members} values={people} onToggle={toggle(people, setPeople)} /></div></AtomSection>
   <AtomSection id="multi-select-search" title="Search and groups" description="Longer lists offer search while preserving the option groups."><div className="max-w-lg px-4 py-5"><MultiSelect label="Add to projects" options={projectOptions} values={projects} onToggle={toggle(projects, setProjects)} placeholder="Choose projects…" /></div></AtomSection>
   <AtomSection id="multi-select-create" title="Create an option" description="A caller-provided callback supports creating a new option from the search text."><div className="max-w-lg px-4 py-5"><MultiSelect label="Tags" options={availableTags.map((tag) => ({ value: tag, label: tag }))} values={tags} onToggle={toggle(tags, setTags)} onCreate={(text) => { setAvailableTags((current) => [...current, text]); setTags((current) => [...current, text]); }} /></div></AtomSection>
   <AtomSection id="multi-select-disabled" title="Disabled"><div className="max-w-lg px-4 py-5"><MultiSelect label="Locked members" options={members} values={["ada"]} disabled onToggle={() => undefined} /></div></AtomSection>
   <AtomUsage label="Multi select" code={`<MultiSelect\n  label="Assign members"\n  options={options}\n  values={values}\n  onToggle={(value, on) => setValues(on ? [...values, value] : values.filter(v => v !== value))}\n/>`} />
  </AtomShowcase>
 );
}

