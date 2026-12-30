import { useState } from "react";
import { Fab, Stack } from "@twodb/blocks/atoms";
import { Plus, Send } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function FabExample() {
  const [pressed, setPressed] = useState("None yet");
  const action = (label: string) => ({ label, onClick: () => setPressed(label) });
  return <AtomShowcase title="FAB" description="A floating action button for the one primary creation action of an app or screen. Use the circular form for a familiar icon, or extend it with a short label.">
    <AtomSection id="fab-circular" title="Circular actions" count={3} description="The accessible label and tooltip are required even when there is no visible text.">
      <div className="flex flex-wrap items-end gap-6 px-4 py-6">{(["sm", "md", "lg"] as const).map((size) => <Stack key={size} align="center" gap="sm"><Fab {...action(`${size} FAB`)} placement="static" size={size} icon={<Plus />} /><code className="typ-code">{size}</code></Stack>)}</div>
      <p className="typ-caption border-t border-outline px-4 py-3">Last action: {pressed}</p>
    </AtomSection>
    <AtomSection id="fab-extended" title="Extended action" description="Use a short label when the icon alone is not familiar enough.">
      <div className="flex flex-wrap items-center gap-4 px-4 py-6"><Fab {...action("Send feedback")} placement="static" size="md" icon={<Send />}>Send feedback</Fab><Fab {...action("Add transaction")} placement="static" tone="secondary" icon={<Plus />}>Add transaction</Fab></div>
    </AtomSection>
    <AtomSection id="fab-docked" title="Docked inside a container" description="Use placement=container with a relative parent so an embedded app owns the action. viewport is the default for a full app window.">
      <div className="relative h-48 bg-stone"><p className="typ-body-muted max-w-md p-4">The action stays above the lower-right corner of this container, independent of its content.</p><Fab {...action("Docked add")} placement="container" size="md" icon={<Plus />} /></div>
    </AtomSection>
    <AtomSection id="fab-states" title="Tones and states" count={4}>
      <div className="flex flex-wrap items-center gap-4 px-4 py-6"><Fab {...action("Accent FAB")} placement="static" size="md" tone="accent" icon={<Plus />} /><Fab {...action("Danger FAB")} placement="static" size="md" tone="danger" icon={<Plus />} /><Fab label="Loading FAB" placement="static" size="md" loading icon={<Plus />} /><Fab label="Disabled FAB" placement="static" size="md" disabled icon={<Plus />} /></div>
    </AtomSection>
    <AtomUsage label="Fab" code={`<Fab label="Add transaction" icon={<Plus />} onClick={add} />\n\n// Embedded app or preview:\n<div className="relative">\n  <Fab label="Add transaction" placement="container" icon={<Plus />} />\n</div>`} />
  </AtomShowcase>;
}
