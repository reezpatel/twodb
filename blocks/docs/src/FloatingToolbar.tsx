import { useState } from "react";
import { Button, Checkbox, FloatingToolbar, Stack } from "@twodb/blocks/atoms";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function FloatingToolbarExample() {
  const [selected, setSelected] = useState(false);
  return <AtomShowcase title="Floating toolbar" description="Contextual actions that float above content without changing its layout. Useful for selections in lists and tables.">
    <AtomSection id="floating-toolbar-selection" title="Selection actions" description="Select the example row to reveal its actions. The toolbar stays inside the relative content container.">
      <div className="relative min-h-56 bg-stone p-4">
        <Stack direction="row" align="center" gap="sm" className="rounded-lg border border-outline bg-card p-3"><Checkbox size="sm" checked={selected} onCheckedChange={(value) => setSelected(value === true)} aria-label="Select example" /><span className="typ-body">Example item</span></Stack>
        {selected ? <FloatingToolbar label="One item selected" summary="1 selected" placement="container"><Button size="sm" variant="ghost"><Pencil /> Edit</Button><Button size="sm" variant="ghost"><Plus /> Add tag</Button><Button size="sm" variant="outlineDanger"><Trash2 /> Delete</Button><Button size="sm" variant="ghost" onClick={() => setSelected(false)}>Clear</Button></FloatingToolbar> : null}
      </div>
    </AtomSection>
    <AtomSection id="floating-toolbar-static" title="Static composition" description="placement=static keeps the same surface in documentation, cards, or embedded flows without positioning it.">
      <div className="px-4 py-5"><FloatingToolbar label="Example actions" summary="2 selected" placement="static" size="sm"><Button size="sm" variant="ghost">Change category</Button><Button size="sm" variant="ghost">Add tag</Button></FloatingToolbar></div>
    </AtomSection>
    <AtomUsage label="FloatingToolbar" code={`{selected.length ? (\n  <FloatingToolbar\n    label={\`\${selected.length} transactions selected\`}\n    summary={\`\${selected.length} selected\`}\n    placement="container"\n  >\n    <Button size="sm" variant="ghost">Change category</Button>\n    <Button size="sm" variant="ghost">Add tag</Button>\n  </FloatingToolbar>\n) : null}`} />
  </AtomShowcase>;
}
