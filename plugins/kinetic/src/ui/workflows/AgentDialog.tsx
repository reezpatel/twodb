import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  AgentConfigForm,
  Alert,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  InlineEdit,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  ToolGroup,
  Button,
  type AgentConfigValue,
} from "@twodb/blocks";
import type { AgentAccess, AgentCatalog, AutomationAgent, KineticClient, Space } from "../lib/kinetic-client";

const EDITABLE_TYPE = "automation";

/**
 * Big dialog to manage a decode automation agent without leaving the workflow: Instruction, Configure (model, runner,
 * built-in tools — the same form Decode uses) and Access (which Toolkit connectors / TwoDB tools it may call).
 * Non-automation agents open read-only; they're managed in Decode.
 */
export function AgentDialog({
  agentId,
  client,
  spaces,
  onClose,
  onChanged,
}: {
  agentId: string;
  client: KineticClient;
  spaces: Space[];
  onClose: () => void;
  /** Called after any save so the node's dropdown can refresh. */
  onChanged: (agent: AutomationAgent) => void;
}) {
  const [agent, setAgent] = useState<AutomationAgent | null>(null);
  const [catalog, setCatalog] = useState<AgentCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("instruction");
  const editable = agent?.type === EDITABLE_TYPE;

  useEffect(() => {
    client
      .agent(agentId)
      .then(setAgent)
      .catch((e: Error) => setError(e.message));
    client
      .agentCatalog()
      .then(setCatalog)
      .catch((e: Error) => setError(e.message));
  }, [client, agentId]);

  const save = useCallback(
    async (patch: Record<string, unknown>) => {
      const next = await client.updateAgent(agentId, patch);
      setAgent((cur) => ({ ...(cur as AutomationAgent), ...next, instruction: next.instruction ?? (patch.instruction as string | undefined) ?? cur?.instruction }));
      onChanged(next);
    },
    [client, agentId, onChanged],
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="app">
        <div className="flex min-h-0 w-full flex-1 flex-col">
          <DialogHeader className="shrink-0 px-6 pt-5">
            <DialogTitle className="sr-only">Configure agent</DialogTitle>
            <DialogDescription className="sr-only">Instruction, model, tools and access for this agent.</DialogDescription>
            {agent ? (
              <>
                <div className="flex items-center gap-2">
                  <InlineEdit value={agent.name} placeholder="Agent name" required disabled={!editable} onSave={(name) => save({ name })} />
                  <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-muted">{agent.type.replace(/_/g, " ")}</span>
                </div>
                <InlineEdit
                  value={agent.description ?? ""}
                  placeholder="Add a description"
                  disabled={!editable}
                  onSave={(description) => save({ description })}
                  textSize="subtitle"
                />
              </>
            ) : null}
          </DialogHeader>

          {error ? <Alert tone="danger" className="mx-6 mt-3">{error}</Alert> : null}
          {!agent && !error ? (
            <div className="flex flex-1 items-center justify-center text-ink-muted">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : null}
          {agent && !editable ? (
            <Alert tone="info" className="mx-6 mt-3">
              This is a {agent.type.replace(/_/g, " ")} agent, so it can only be edited in Decode. Create an automation agent to manage it here.
            </Alert>
          ) : null}

          {agent ? (
            <Tabs value={tab} onValueChange={setTab} className="mt-3 flex min-h-0 flex-1 flex-col">
              <TabsList variant="line" size="md" className="shrink-0 px-6">
                <TabsTrigger value="instruction">Instruction</TabsTrigger>
                <TabsTrigger value="config">Configure</TabsTrigger>
                <TabsTrigger value="access">Tool access</TabsTrigger>
              </TabsList>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <TabsContent value="instruction" className="mt-0 h-full">
                  <InstructionPane key={agent.id} agent={agent} editable={editable} onSave={(instruction) => save({ instruction })} />
                </TabsContent>
                <TabsContent value="config" className="mt-0">
                  <ConfigPane agent={agent} catalog={catalog} spaces={spaces} client={client} editable={editable} onSave={save} />
                </TabsContent>
                <TabsContent value="access" className="mt-0">
                  <AccessPane agentId={agent.id} client={client} editable={editable} />
                </TabsContent>
              </div>
            </Tabs>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function InstructionPane({ agent, editable, onSave }: { agent: AutomationAgent; editable: boolean; onSave: (v: string) => Promise<void> }) {
  const [text, setText] = useState(agent.instruction ?? "");
  const [saved, setSaved] = useState(agent.instruction ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = text !== saved;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onSave(text);
      setSaved(text);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex h-full min-h-[24rem] flex-col gap-3 px-6 py-4">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-[12px] text-ink-muted">The system prompt for this agent. Each workflow step adds its own prompt on top of it.</p>
        <span className="shrink-0 font-mono text-[11px] text-ink-muted">{text.length.toLocaleString()} chars</span>
        {editable ? (
          <Button size="sm" variant="primary" disabled={!dirty || busy} onClick={() => void save()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null} {dirty ? "Save" : "Saved"}
          </Button>
        ) : null}
      </div>
      {err ? <p className="text-[12px] text-destructive">{err}</p> : null}
      <Textarea
        font="mono"
        height="lg"
        className="flex-1"
        aria-label="Agent instruction"
        readOnly={!editable}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "s") {
            e.preventDefault();
            if (dirty && !busy && editable) void save();
          }
        }}
        placeholder={"You are a careful triager.\n\nWhen you are given an issue…"}
      />
    </div>
  );
}

function ConfigPane({
  agent,
  catalog,
  spaces,
  client,
  editable,
  onSave,
}: {
  agent: AutomationAgent;
  catalog: AgentCatalog | null;
  spaces: Space[];
  client: KineticClient;
  editable: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
}) {
  if (!catalog)
    return (
      <div className="flex justify-center py-10 text-ink-muted">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  return (
    <fieldset disabled={!editable} className={editable ? undefined : "pointer-events-none opacity-70"}>
      <AgentConfigForm
        value={{
          tools: agent.tools ?? [],
          model: agent.model ?? null,
          runner: agent.runner ?? null,
          directory: agent.directory ?? null,
          spaceIds: agent.spaceIds?.length ? agent.spaceIds : [agent.spaceId],
          compactPercent: agent.compactPercent ?? null,
          compactTokens: agent.compactTokens ?? null,
        }}
        models={catalog.models}
        toolCatalog={catalog.tools}
        spaces={spaces}
        loadRunners={async () => catalog.runners}
        listDir={(runner, path) => client.agentFsList(runner, path)}
        makeDir={(runner, path) => client.agentFsMkdir(runner, path)}
        onSave={(v: AgentConfigValue) => onSave({ ...v })}
      />
    </fieldset>
  );
}

/** Toolkit side: which connector instances this agent may call, and its TwoDB tool allow-list. */
function AccessPane({ agentId, client, editable }: { agentId: string; client: KineticClient; editable: boolean }) {
  const [access, setAccess] = useState<AgentAccess | null>(null);
  const [connectors, setConnectors] = useState<Record<string, boolean>>({});
  const [twodb, setTwodb] = useState<Set<string>>(new Set());
  const [openApps, setOpenApps] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((a: AgentAccess) => {
    setAccess(a);
    setConnectors(Object.fromEntries(a.connectors.map((c) => [c.id, c.allowed])));
    setTwodb(new Set(a.twodb.enabled));
  }, []);
  useEffect(() => {
    client
      .agentAccess(agentId)
      .then(load)
      .catch((e: Error) => setError(e.message));
  }, [client, agentId, load]);

  const groups = useMemo(() => {
    const by = new Map<string, { slug: string; appName: string; tools: AgentAccess["twodb"]["catalog"] }>();
    for (const t of access?.twodb.catalog ?? []) {
      const g = by.get(t.app) ?? { slug: t.app, appName: t.appName, tools: [] };
      g.tools.push(t);
      by.set(t.app, g);
    }
    return [...by.values()];
  }, [access]);

  const dirty = useMemo(() => {
    if (!access) return false;
    const connectorsChanged = access.connectors.some((c) => connectors[c.id] !== c.allowed);
    const saved = new Set(access.twodb.enabled);
    return connectorsChanged || saved.size !== twodb.size || [...twodb].some((k) => !saved.has(k));
  }, [access, connectors, twodb]);

  const save = async () => {
    if (!access) return;
    setBusy(true);
    setError(null);
    try {
      const changed = Object.fromEntries(access.connectors.filter((c) => connectors[c.id] !== c.allowed).map((c) => [c.id, connectors[c.id]!]));
      load(await client.setAgentAccess(agentId, { connectors: changed, twodbTools: [...twodb] }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleTools = (keys: string[], on: boolean) =>
    setTwodb((cur) => {
      const next = new Set(cur);
      for (const k of keys) (on ? next.add(k) : next.delete(k));
      return next;
    });

  if (!access && !error)
    return (
      <div className="flex justify-center py-10 text-ink-muted">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-5">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-[12px] text-ink-muted">Which Toolkit tools this agent may call when a workflow runs it.</p>
        {editable ? (
          <Button size="sm" variant="primary" disabled={!dirty || busy} onClick={() => void save()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null} Save changes
          </Button>
        ) : null}
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {access?.errors.length ? <Alert tone="warning">Some Toolkit data didn't load: {access.errors.join("; ")}</Alert> : null}

      <section>
        <h3 className="mb-1 text-[11px] font-medium uppercase tracking-wide text-ink-muted">Connectors</h3>
        <p className="mb-2 text-[12px] text-ink-muted">Allowing an instance gives the agent all of its commands.</p>
        {access?.connectors.length === 0 ? <p className="text-[12px] text-ink-muted">No connector instances yet. Add them in Toolkit.</p> : null}
        <ul className="grid gap-px">
          {(access?.connectors ?? []).map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 hover:bg-surface-muted/60">
                <span className="mt-0.5">
                  <Checkbox checked={connectors[c.id] ?? false} disabled={!editable} onCheckedChange={(v) => setConnectors((cur) => ({ ...cur, [c.id]: Boolean(v) }))} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] text-ink">
                    {c.name} <span className="font-mono text-[11px] text-ink-muted">{c.templateId}</span>
                    {c.enabled ? null : <span className="ml-1.5 text-[11px] text-warning">disabled</span>}
                  </span>
                  <span className="block truncate text-[12px] text-ink-muted">{c.commands.map((x) => x.name).join(", ") || "no commands"}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="mb-1 text-[11px] font-medium uppercase tracking-wide text-ink-muted">TwoDB tools</h3>
        <p className="mb-2 text-[12px] text-ink-muted">Other TwoDB apps' APIs. None are enabled by default.</p>
        <div className="flex flex-col gap-3">
          {groups.map((g) => (
            <ToolGroup
              key={g.slug}
              appName={g.appName}
              slug={g.slug}
              tools={g.tools}
              enabled={twodb}
              open={openApps[g.slug] ?? false}
              disabled={!editable || busy}
              onOpenChange={(o) => setOpenApps((s) => ({ ...s, [g.slug]: o }))}
              onToggle={toggleTools}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
