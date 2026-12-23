import { useState } from "react";
import { Field, FormDialog, ScopePicker, Text, Textarea } from "@twodb/blocks";
import { type Scope } from "./lib/toolkit-client.js";
import { useToolkit } from "./lib/toolkit-context.js";
import type { ToolkitData } from "./hooks/useToolkitData.js";

/** Paste an editor's `mcpServers` JSON and import every http/sse entry. */
export function ImportDialog({ data, onClose }: { data: ToolkitData; onClose: () => void }) {
  const { client: toolkitClient } = useToolkit();
  const [text, setText] = useState("");
  const [scope, setScope] = useState<Scope>({ all: true, ids: [] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ created: number; skipped: Array<{ name: string; reason: string }> } | null>(null);

  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await toolkitClient.importMcp(text, scope);
      setResult({ created: r.created.length, skipped: r.skipped });
      await data.refreshMcp();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Import MCP servers" submitLabel="Import" cancelLabel="Close" busy={busy} submitDisabled={!text.trim()} onSubmit={() => void run()} error={err}>
      <Text variant="caption">
        Paste the standard <code className="font-mono">{`{ "mcpServers": { … } }`}</code> JSON (VS Code / Claude Desktop / Cursor). stdio entries are skipped.
      </Text>
      <Textarea
        font="mono"
        height="md"
        rows={8}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`{\n  "mcpServers": {\n    "example": { "type": "http", "url": "https://mcp.example.com/mcp" }\n  }\n}`}
      />
      <Field label="Spaces" size="sm">
        <ScopePicker spaces={data.spaces} value={scope} onChange={setScope} />
      </Field>
      {result ? (
        <Text variant="caption">
          Imported {result.created} server{result.created === 1 ? "" : "s"}
          {result.skipped.length ? ` · skipped ${result.skipped.length} (${result.skipped.map((s) => `${s.name}: ${s.reason}`).join("; ")})` : ""}
        </Text>
      ) : null}
    </FormDialog>
  );
}
