import { useState } from "react";
import { Composer } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function AiComposerExample() {
 const [value, setValue] = useState("");
 const [sent, setSent] = useState(false);
 return <AtomShowcase category="elements" title="AI composer" description="Write to an agent with suggestions, attachments, and send actions."><AtomSection id="ai-composer-default" title="Default"><div className="p-4"><Composer label="Message your agent" placeholder="Ask your agent anything…" value={value} onChange={setValue} onSend={() => { setSent(true); setValue(""); }} suggestions={value ? [{ id: "plan", name: "Create a plan", description: "Break this into actionable steps" }, { id: "docs", name: "Explain Blocks", description: "Summarize the shared component language" }] : []} onPick={(suggestion) => setValue(suggestion.name)} /></div>{sent ? <p className="typ-caption border-t border-outline px-4 py-3">Message sent.</p> : null}</AtomSection><AtomUsage label="AI composer" code={`<Composer label="Message" value={value} onChange={setValue} onSend={send} />`} /></AtomShowcase>;
}

