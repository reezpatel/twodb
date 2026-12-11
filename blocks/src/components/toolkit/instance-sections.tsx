import * as React from "react";
import { Loader2, Play, Plus, Trash2, Wrench } from "lucide-react";
import { Alert } from "../ui/alert/alert";
import { Badge } from "../ui/badge/badge";
import { Button } from "../ui/button/button";
import { Field } from "../ui/field/field";
import { Input } from "../ui/form/input";
import { Switch } from "../ui/form/switch";
import { Label } from "../ui/form/label";
import { IconButton } from "../ui/icon-button/icon-button";
import { JsonView } from "../ui/json/json-editor";
import { ExpandableItem, ItemList, ListItem } from "../ui/list/list";
import { Select } from "../ui/select/select";
import { StatusDot } from "../analytics/stat-widget";

/* ---------- Tools ---------- */

export interface ToolParamSpec {
  type: string;
  description?: string;
  required?: boolean;
  options?: string[];
}
export interface InvocableTool {
  id: string;
  name: string;
  description: string;
  params: Record<string, ToolParamSpec>;
}

export interface InstanceToolsListProps {
  tools: InvocableTool[];
  /** Runs a tool with typed params; resolves its output. */
  onRun: (tool: InvocableTool, params: Record<string, unknown>) => Promise<unknown>;
}

/** Invocable tool list: expand → fill params → Run → see output. */
function InstanceToolsList({ tools, onRun }: InstanceToolsListProps) {
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [params, setParams] = React.useState<Record<string, string>>({});
  const [output, setOutput] = React.useState<unknown>(null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const run = async (tool: InvocableTool) => {
    setBusy(true);
    setErr(null);
    setOutput(null);
    try {
      const typed: Record<string, unknown> = {};
      for (const [k, spec] of Object.entries(tool.params)) {
        const v = params[`${tool.id}.${k}`];
        if (v === undefined || v === "") continue;
        typed[k] = spec.type === "number" ? Number(v) : v;
      }
      setOutput(await onRun(tool, typed));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-[12px] text-ink-muted">
        {tools.length} tools available on this instance. Other apps invoke them as <code className="font-mono">POST /api/tools/&#123;toolId&#125;/invoke</code>.
      </p>
      <ItemList className="mt-3">
        {tools.map((tool) => (
          <ExpandableItem
            key={tool.id}
            icon={<Wrench />}
            title={tool.name}
            description={tool.description}
            open={openId === tool.id}
            onOpenChange={(o) => {
              setOpenId(o ? tool.id : null);
              setOutput(null);
              setErr(null);
            }}
          >
            {Object.keys(tool.params).length === 0 ? (
              <p className="text-[12px] text-ink-muted">No parameters.</p>
            ) : (
              <div className="grid gap-2">
                {Object.entries(tool.params).map(([k, spec]) => {
                  const key = `${tool.id}.${k}`;
                  return (
                    <Field
                      key={k}
                      size="sm"
                      label={
                        <>
                          <span className="font-mono">{k}</span> — {spec.description}
                          {spec.required ? " *" : ""}
                        </>
                      }
                    >
                      {spec.type === "enum" && spec.options ? (
                        <Select size="sm" value={params[key] ?? ""} onChange={(e) => setParams({ ...params, [key]: e.target.value })}>
                          <option value="">—</option>
                          {spec.options.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Input size="sm" font="mono" value={params[key] ?? ""} placeholder={spec.type} onChange={(e) => setParams({ ...params, [key]: e.target.value })} />
                      )}
                    </Field>
                  );
                })}
              </div>
            )}
            <div className="mt-3 flex items-center gap-2">
              <Button size="sm" disabled={busy} onClick={() => void run(tool)}>
                {busy ? <Loader2 className="animate-spin" /> : <Play />} Run
              </Button>
              {err ? <span className="text-[12px] text-destructive">{err}</span> : null}
            </div>
            {output !== null ? (
              <div className="mt-3 max-h-64 overflow-auto">
                <JsonView value={output} />
              </div>
            ) : null}
          </ExpandableItem>
        ))}
      </ItemList>
    </div>
  );
}

/* ---------- Broadcasts ---------- */

export interface BroadcastItem {
  id: string;
  event: string;
  payload: unknown;
  createdAt: string;
}

function BroadcastsFeed({ events, live, error }: { events: BroadcastItem[] | null; live: boolean; error?: string | null }) {
  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex items-center justify-between">
        <p className="text-[12px] text-ink-muted">
          Recent broadcasts of this instance. Listen from any app via <code className="font-mono">GET /api/events?instanceId=…</code> or the SSE stream.
        </p>
        <span className="flex items-center gap-1.5 text-[11px] text-ink-muted">
          <StatusDot tone={live ? "ok" : "idle"} pulse={live} /> {live ? "live" : "offline"}
        </span>
      </div>
      {error ? <p className="mt-2 text-[12px] text-destructive">{error}</p> : null}
      {events === null ? (
        <div className="mt-8 flex justify-center text-ink-muted">
          <Loader2 className="size-4 animate-spin" />
        </div>
      ) : events.length === 0 ? (
        <p className="mt-8 text-center text-[13px] text-ink-muted">No broadcasts yet — the poller emits events when work items change.</p>
      ) : (
        <ItemList className="mt-3 gap-1.5">
          {events.map((e) => (
            <ListItem key={e.id} density="compact" className="flex items-start gap-3">
              <Badge className="font-mono">{e.event}</Badge>
              <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-[11px] text-ink-muted">{JSON.stringify(e.payload)}</pre>
              <span className="shrink-0 text-[10px] text-ink-muted">{new Date(e.createdAt).toLocaleTimeString()}</span>
            </ListItem>
          ))}
        </ItemList>
      )}
    </div>
  );
}

/* ---------- Queues ---------- */

export interface QueueItem {
  id: string;
  name: string;
  pending: number;
  createdAt: string;
}

export interface QueuesPanelProps {
  queues: QueueItem[] | null;
  name: string;
  onNameChange: (name: string) => void;
  busy?: boolean;
  error?: string | null;
  onCreate: () => void;
  onNext: (name: string) => void;
  onDelete: (name: string) => void;
  /** Last drained item, shown below the list. */
  drained?: unknown;
}

function QueuesPanel({ queues, name, onNameChange, busy, error, onCreate, onNext, onDelete, drained }: QueuesPanelProps) {
  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-[12px] text-ink-muted">
        Durable queues other apps requested for this instance's broadcasts — every event is inserted, so nothing is lost when a live broadcast is dropped. Consume with{" "}
        <code className="font-mono">POST /api/queues/&#123;instanceId&#125;/&#123;name&#125;/next</code>.
      </p>
      <div className="mt-3 flex gap-2">
        <Input font="mono" value={name} onChange={(e) => onNameChange(e.target.value)} placeholder="queue-name (e.g. twoloop-sync)" />
        <Button disabled={busy || !/^[\w][\w-]*$/.test(name.trim())} onClick={onCreate}>
          <Plus /> Request queue
        </Button>
      </div>
      {error ? <p className="mt-2 text-[12px] text-destructive">{error}</p> : null}
      {queues === null ? (
        <div className="mt-8 flex justify-center text-ink-muted">
          <Loader2 className="size-4 animate-spin" />
        </div>
      ) : queues.length === 0 ? (
        <p className="mt-8 text-center text-[13px] text-ink-muted">No queues requested yet.</p>
      ) : (
        <ItemList className="mt-3">
          {queues.map((q) => (
            <ListItem key={q.id} className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[13px] font-semibold text-ink">{q.name}</p>
                <p className="text-[11px] text-ink-muted">
                  {q.pending} pending · created {new Date(q.createdAt).toLocaleString()}
                </p>
              </div>
              {q.pending > 0 ? (
                <Button size="sm" variant="secondary" onClick={() => onNext(q.name)}>
                  <Play /> Next
                </Button>
              ) : null}
              <IconButton label={`Delete queue ${q.name}`} variant="danger" onClick={() => onDelete(q.name)}>
                <Trash2 />
              </IconButton>
            </ListItem>
          ))}
        </ItemList>
      )}
      {drained ? (
        <div className="mt-4 max-h-64 overflow-auto">
          <JsonView value={drained} />
        </div>
      ) : null}
    </div>
  );
}

/* ---------- Settings form ---------- */

export interface InstanceSettingsFormProps {
  templateName: string;
  templateDescription: string;
  instanceId: string;
  toolPrefix: string;
  scopePicker: React.ReactNode;
  agentPicker: React.ReactNode;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  dirty: boolean;
  busy?: boolean;
  saved?: boolean;
  error?: string | null;
  onSave: () => void;
}

function InstanceSettingsForm(p: InstanceSettingsFormProps) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <div>
        <p className="text-[12px] font-medium text-ink-muted">Template</p>
        <p className="text-[13px] text-ink">
          {p.templateName} — {p.templateDescription}
        </p>
      </div>
      <div>
        <p className="text-[12px] font-medium text-ink-muted">Instance id</p>
        <p className="font-mono text-[12px] text-ink-muted">{p.instanceId}</p>
        <p className="mt-1 text-[11px] text-ink-muted">
          Agents address these tools by name — <code className="font-mono">{p.toolPrefix}_&lt;command&gt;</code> via Decode's <code className="font-mono">call_tool</code>.
        </p>
      </div>
      <Field label="Spaces" size="sm">{p.scopePicker}</Field>
      <Field label="Agent access" size="sm">{p.agentPicker}</Field>
      <div className="flex items-center gap-2">
        <Switch id="instance-enabled" checked={p.enabled} onCheckedChange={p.onEnabledChange} />
        <Label htmlFor="instance-enabled">Enabled</Label>
      </div>
      {p.error ? <Alert tone="danger">{p.error}</Alert> : null}
      <div>
        <Button disabled={p.busy || !p.dirty} onClick={p.onSave}>
          {p.busy ? <Loader2 className="animate-spin" /> : p.saved ? "Saved" : "Save"}
        </Button>
      </div>
    </div>
  );
}

export { InstanceToolsList, BroadcastsFeed, QueuesPanel, InstanceSettingsForm };
