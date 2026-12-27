import { useState } from "react";
import { Button, Kbd } from "@twodb/blocks/atoms";
import { CommandPalette } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function CommandPaletteExample() { const [open, setOpen] = useState(false); return <AtomShowcase category="elements" title="Command palette" description="A searchable command surface for keyboard-first workflows."><AtomSection id="command-palette-default" title="Default"><div className="flex items-center gap-3 px-4 py-5"><Button onClick={() => setOpen(true)}>Open command palette</Button><Kbd>⌘ K</Kbd></div><CommandPalette open={open} onOpenChange={setOpen} items={[{ id: "new", label: "New project", description: "Create a project" }, { id: "theme", label: "Change theme", description: "Open appearance settings" }, { id: "docs", label: "Open documentation", description: "Read the Blocks guide" }]} /></AtomSection><AtomUsage label="Command palette" code={`<CommandPalette open={open} onOpenChange={setOpen} items={commands} />`} /></AtomShowcase>; }

