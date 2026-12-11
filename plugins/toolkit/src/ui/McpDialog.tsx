import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { AgentAccessPicker, Button, Field, FormDialog, IconButton, Input, Label, ScopePicker, Stack, Switch, ToggleChip } from "@twodb/blocks";
import { type McpServer, type McpTransport, type Scope } from "./lib/toolkit-client.js";
import { useToolkit } from "./lib/toolkit-context.js";
import type { ToolkitData } from "./hooks/useToolkitData.js";

const TRANSPORTS: McpTransport[] = ["auto", "http", "sse"];

/** Add/edit dialog for an MCP server (name, url, transport, headers, scope). */
export function McpDialog({ data, initial, onClose }: { data: ToolkitData; initial: McpServer | null; onClose: () => void }) {
  const { client: toolkitClient } = useToolkit();
  const [name, setName] = useState(initial?.name ?? "");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [transport, setTransport] = useState<McpTransport>(initial?.transport ?? "auto");
  const [headerRows, setHeaderRows] = useState<Array<{ k: string; v: string }>>(Object.entries(initial?.headers ?? {}).map(([k, v]) => ({ k, v: String(v) })));
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [scope, setScope] = useState<Scope>(initial?.scope ?? { all: true, ids: [] });
  const [agentIds, setAgentIds] = useState<string[]>(initial?.agentIds ?? []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => setErr(null), [name, url, transport, headerRows, scope]);

  const headers = Object.fromEntries(headerRows.filter((r) => r.k.trim()).map((r) => [r.k.trim(), r.v]));
  const setRow = (i: number, patch: Partial<{ k: string; v: string }>) => setHeaderRows(headerRows.map((r, j) => (i === j ? { ...r, ...patch } : r)));

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { name: name.trim(), url: url.trim(), transport, headers, enabled, scope, agentIds };
      if (initial) await toolkitClient.updateMcp(initial.id, body);
      else await toolkitClient.createMcp(body);
      await data.refreshMcp();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={initial ? `Edit ${initial.name}` : "Add MCP server"}
      submitLabel={initial ? "Save" : "Add"}
      busy={busy}
      submitDisabled={!name.trim() || !url.trim()}
      onSubmit={() => void save()}
      error={err}
    >
      <Field label="Name" size="sm">
        <Input font="mono" value={name} onChange={(e) => setName(e.target.value)} placeholder="my-server" />
      </Field>
      <Field label="URL" size="sm">
        <Input font="mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mcp.example.com/mcp" />
      </Field>
      <Field label="Transport" size="sm">
        <Stack direction="row" gap="xs">
          {TRANSPORTS.map((t) => (
            <ToggleChip key={t} shape="box" active={transport === t} onClick={() => setTransport(t)}>
              {t}
            </ToggleChip>
          ))}
        </Stack>
      </Field>
      <Field label="Headers" size="sm" hint="Values may use <ENV_NAME> to inject a toolkit env var (keeps secrets out of the DB).">
        <Stack gap="sm">
          {headerRows.map((row, i) => (
            <Stack key={i} direction="row" gap="sm">
              <Input font="mono" value={row.k} onChange={(e) => setRow(i, { k: e.target.value })} placeholder="Authorization" />
              <Input font="mono" value={row.v} onChange={(e) => setRow(i, { v: e.target.value })} placeholder="Bearer …" />
              <IconButton label="Remove header" onClick={() => setHeaderRows(headerRows.filter((_, j) => j !== i))}>
                <X />
              </IconButton>
            </Stack>
          ))}
          <Button type="button" size="sm" variant="ghost" className="self-start" onClick={() => setHeaderRows([...headerRows, { k: "", v: "" }])}>
            + Add header
          </Button>
        </Stack>
      </Field>
      <Field label="Spaces" size="sm">
        <ScopePicker spaces={data.spaces} value={scope} onChange={setScope} />
      </Field>
      <Field label="Agent access" size="sm">
        <AgentAccessPicker agents={data.agents} value={agentIds} onChange={setAgentIds} />
      </Field>
      <div className="flex items-center gap-2">
        <Switch id="mcp-enabled" checked={enabled} onCheckedChange={setEnabled} />
        <Label htmlFor="mcp-enabled">Enabled</Label>
      </div>
    </FormDialog>
  );
}
