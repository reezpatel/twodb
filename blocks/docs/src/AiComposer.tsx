import { useState } from "react";
import { Button, Stack } from "@twodb/blocks/atoms";
import { AIComposer } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const commands = [
 { id: "review", name: "review", description: "Review the referenced files", insert: "/review " },
 { id: "explain", name: "explain", description: "Explain the implementation", insert: "/explain " },
];

export function AiComposerExample() {
 const [external, setExternal] = useState<"ready" | "submitted" | "streaming" | "error">("ready");
 const [externalMessage, setExternalMessage] = useState("/review @pricing-table.tsx for accessibility.");
 return <AtomShowcase category="compound" title="AI composer" description="Externally driven agent composition with file search, commands, attachments, model selection, and cancellation.">
  <AtomSection id="ai-composer-external" title="Externally driven run" description="Pass the status from an AI SDK chat. Submitted and streaming show Stop; ready completes the run; error restores the message when the box is empty.">
   <div className="p-3 sm:p-5"><AIComposer commands={commands} tokenLimit={200000} usage={{ input: 192400, output: 18600, context: 84200, cost: 1.84 }} defaultValue={externalMessage} status={external} onSubmit={(message) => { setExternalMessage(message.text);  }} /><Stack direction="row" gap="xs" wrap className="mt-3">{(["ready", "submitted", "streaming", "error"] as const).map((value) => <Button key={value} size="compact" variant={external === value ? "selected" : "outline"} onClick={() => setExternal(value)}>{value}</Button>)}</Stack></div>
  </AtomSection>
  <AtomUsage label="AIComposer" code={`import { AIComposer } from "@twodb/blocks/compound";\n\n<AIComposer\n  sources={sources}
  commands={commands}\n  models={models}\n  defaultModel="Claude Opus 5.6"\n  tokenLimit={200000}\n  usage={{ input: 192400, output: 18600, context: 84200, cost: 1.84 }}\n  accept="image/*,.pdf,.txt"\n  maxFiles={3}\n  maxFileSize={1024 * 1024}\n  onSubmit={async (message, { signal }) => {\n    await sendToAgent(message, { signal });\n  }}\n  onStop={stopAgent}\n  onError={showFileError}\n/>`} />
 </AtomShowcase>;
}

