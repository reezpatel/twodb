import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, MessageSquarePlus } from "lucide-react";
import { AgentConfigForm, Button, Checkbox, Dialog, DialogContent, DialogHeader, DialogTitle, InlineEdit, Select, Tabs, TabsList, TabsTrigger } from "@twodb/blocks";
import { artisanClient, type AgentInfo, type DirectoryInfo, type ModelInfo, type SessionInfo, type SpaceInfo, type ToolInfo } from "../../lib/decode-client.js";
import { cn } from "../../lib/cn.js";
import { OvertypeEditor } from "../../components/ui/overtype-editor.js";
import { FolderPicker } from "../shell/partials/FolderPicker.js";
import { SpaceMultiSelect } from "./partials/SpaceMultiSelect.js";
import { RunnerStep, Stepper } from "../shell/partials/DirectoryDialog.js";

type AgentTab = "instruction" | "config" | "sessions";
const TABS: Array<{ id: AgentTab; label: string }> = [
  { id: "instruction", label: "Instruction" },
  { id: "config", label: "Config" },
  { id: "sessions", label: "Sessions" },
];

export interface AgentViewProps {
  agentId: string;
  models: ModelInfo[];
  directories: DirectoryInfo[];
  /** Create a session that runs as this agent and open it. */
  onStartChat: (input: { runner: string; directory: string; directoryId?: string; model: string; agentId: string; spaceId?: string }) => Promise<void>;
  /** Open a session as an app-level tab. */
  onOpenSession: (session: SessionInfo) => void;
  /** Called after any save so the sidebar list refreshes. */
  onChanged: () => void | Promise<void>;
}

/** Agent page: name + description (click to edit) over Instruction / Config / Sessions tabs. */
export function AgentView({ agentId, models, directories, onStartChat, onOpenSession, onChanged }: AgentViewProps) {
  const [agent, setAgent] = useState<AgentInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<AgentTab>("instruction");

  useEffect(() => {
    setAgent(null);
    setError(null);
    setTab("instruction");
    artisanClient
      .getAgent(agentId)
      .then(setAgent)
      .catch((e: Error) => setError(e.message));
  }, [agentId]);

  const save = useCallback(
    async (patch: Parameters<typeof artisanClient.updateAgent>[1]) => {
      const next = await artisanClient.updateAgent(agentId, patch);
      setAgent((cur) => ({ ...(cur as AgentInfo), ...next, instruction: next.instruction ?? patch.instruction ?? cur?.instruction }));
      void onChanged();
    },
    [agentId, onChanged],
  );

  if (error) return <p className="p-6 text-[13px] text-destructive">{error}</p>;
  if (!agent)
    return (
      <div className="flex flex-1 items-center justify-center text-ink-muted">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );

  // Directory agents are the per-directory defaults: identity is fixed and they have no Sessions tab (their sessions live in the Sessions sidebar tab).
  const locked = agent.type === "directory";
  const tabs = locked ? TABS.filter((t) => t.id !== "sessions") : TABS;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 px-6 pt-5">
        <div className="flex items-center gap-2">
          <InlineEdit
            value={agent.name}
            placeholder="Agent name"
            required
            disabled={locked}
            onSave={(name) => save({ name })}
          />
          <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-muted">{agent.type.replace(/_/g, " ")}</span>
        </div>
        <InlineEdit
          value={agent.description}
          placeholder="Add a description — shown to callers"
          disabled={locked}
          onSave={(description) => save({ description })}
          textSize="subtitle"
        />
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="mt-4">
          <TabsList variant="line" size="md">
            {tabs.map((t) => (
              <TabsTrigger key={t.id} value={t.id}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "instruction" ? <InstructionTab key={agent.id} agent={agent} onSave={(instruction) => save({ instruction })} /> : null}
        {tab === "config" ? <ConfigTab key={agent.id} agent={agent} models={models} onSave={save} /> : null}
        {tab === "sessions" && !locked ? (
          <SessionsTab agent={agent} models={models} directories={directories} onStartChat={onStartChat} onOpen={onOpenSession} />
        ) : null}
      </div>
    </div>
  );
}

/* ───────────── instruction ───────────── */

function InstructionTab({ agent, onSave }: { agent: AgentInfo; onSave: (v: string) => Promise<void> }) {
  const [text, setText] = useState(agent.instruction ?? "");
  const [saved, setSaved] = useState(agent.instruction ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = text !== saved;
  const saveRef = useRef<() => Promise<void>>(async () => {});

  const save = async () => {
    if (!dirty || busy) return;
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

  saveRef.current = save;
  return (
    <div className="flex h-full min-h-[24rem] flex-col gap-3 px-6 py-4">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-[12px] text-ink-muted">
          The system prompt for this agent. It is added to every request it handles, after the built-in tool guidance.
        </p>
        <span className="shrink-0 font-mono text-[11px] text-ink-muted">{text.length.toLocaleString()} chars</span>
        <Button size="sm" variant="primary" disabled={!dirty || busy} onClick={() => void save()}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null} {dirty ? "Save" : "Saved"}
        </Button>
      </div>
      {err ? <p className="text-[12px] text-destructive">{err}</p> : null}
      <OvertypeEditor
        value={saved}
        onChange={setText}
        onSave={() => void saveRef.current()}
        ariaLabel="Agent instruction"
        placeholder={"You are a careful code reviewer.\n\nWhen you are given a diff…"}
        className="min-h-[20rem] flex-1 overflow-hidden rounded-lg bg-surface-muted/50"
      />
    </div>
  );
}

/* ───────────── config ───────────── */

/** Decode binding for the shared agent config form (blocks): supplies the catalogues and persistence. */
function ConfigTab({
  agent,
  models,
  onSave,
}: {
  agent: AgentInfo;
  models: ModelInfo[];
  onSave: (p: {
    tools?: string[];
    model?: string | null;
    runner?: string | null;
    directory?: string | null;
    spaceIds?: string[];
    compactPercent?: number | null;
    compactTokens?: number | null;
  }) => Promise<void>;
}) {
  const [catalog, setCatalog] = useState<ToolInfo[] | null>(null);
  const [spaces, setSpaces] = useState<SpaceInfo[]>([]);
  useEffect(() => {
    artisanClient
      .listTools()
      .then(setCatalog)
      .catch(() => setCatalog([]));
    artisanClient
      .listSpaces()
      .then(setSpaces)
      .catch(() => setSpaces([]));
  }, []);
  const fixed = agent.type === "directory";
  return (
    <AgentConfigForm
      value={{
        tools: agent.tools,
        model: agent.model,
        runner: agent.runner,
        directory: agent.directory,
        spaceIds: agent.spaceIds?.length ? agent.spaceIds : [agent.spaceId],
        compactPercent: agent.compactPercent ?? null,
        compactTokens: agent.compactTokens ?? null,
      }}
      fixed={fixed}
      models={models}
      toolCatalog={catalog}
      spaces={spaces}
      loadRunners={() => artisanClient.listRunners()}
      listDir={(runner, path) => artisanClient.listRunnerDir(runner, path)}
      makeDir={(runner, path) => artisanClient.makeRunnerDir(runner, path)}
      onSave={(v) => onSave(fixed ? { tools: v.tools, model: v.model, spaceIds: v.spaceIds, compactPercent: v.compactPercent, compactTokens: v.compactTokens } : v)}
    />
  );
}

/* ───────────── sessions ───────────── */

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function SessionsTab({
  agent,
  models,
  directories,
  onStartChat,
  onOpen,
}: {
  agent: AgentInfo;
  models: ModelInfo[];
  directories: DirectoryInfo[];
  onStartChat: AgentViewProps["onStartChat"];
  onOpen: (s: SessionInfo) => void;
}) {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [dirId, setDirId] = useState("");
  const [busy, setBusy] = useState(false);
  const [startErr, setStartErr] = useState<string | null>(null);

  useEffect(() => {
    artisanClient
      .listSessions({ agentId: agent.id, archived: "include" })
      .then(setSessions)
      .catch((e: Error) => setErr(e.message));
  }, [agent.id]);
  useEffect(() => {
    if (!dirId && directories[0]) setDirId(directories[0].id);
  }, [directories, dirId]);

  const pinned = Boolean(agent.runner && agent.directory);
  const start = async () => {
    setStartErr(null);
    // Pinned agents run where they are pinned; others run in a directory you choose.
    const dir = pinned ? directories.find((d) => d.runner === agent.runner && d.path === agent.directory) : directories.find((d) => d.id === dirId);
    const runner = pinned ? agent.runner! : dir?.runner;
    const directory = pinned ? agent.directory! : dir?.path;
    const model = agent.model ?? dir?.defaultModel ?? models[0]?.id ?? "";
    if (!runner || !directory) return setStartErr("Pick a directory to run in.");
    if (!model) return setStartErr("No model is available.");
    setBusy(true);
    try {
      await onStartChat({ runner, directory, directoryId: dir?.id, model, agentId: agent.id, spaceId: dir?.spaceId ?? agent.spaceId });
    } catch (e) {
      setStartErr((e as Error).message);
      setBusy(false);
    }
  };
  const onNew = () => (pinned ? void start() : setPicking((v) => !v));

  const header = (
    <div className="flex items-center gap-3 px-3 pb-2">
      <p className="min-w-0 flex-1 text-[12px] text-ink-muted">
        {pinned ? (
          <>
            Chats with this agent run in{" "}
            <span className="font-mono text-ink">
              {agent.runner}:{agent.directory}
            </span>
            .
          </>
        ) : (
          "This agent runs in the directory you pick for each chat."
        )}
      </p>
      <Button size="sm" variant="primary" disabled={busy || (!pinned && directories.length === 0)} onClick={onNew}>
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <MessageSquarePlus className="size-3.5" />} New chat
      </Button>
    </div>
  );

  const picker =
    picking && !pinned ? (
      <div className="mx-3 mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-surface-muted/40 px-3 py-2.5">
        <span className="text-[12px] text-ink-muted">Run in</span>
        <div className="min-w-0 flex-1">
        <Select value={dirId} onValueChange={(v) => setDirId(v)} size="compact" options={directories.map((d) => ({ value: d.id, label: `${d.title} — ${d.runner}:${d.path}` }))} />
        </div>
        <Button size="sm" variant="primary" disabled={busy || !dirId} onClick={() => void start()}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null} Start chat
        </Button>
      </div>
    ) : null;

  const notices = (
    <>
      {!pinned && directories.length === 0 ? <p className="px-3 pb-2 text-[12px] text-warning">Add a directory first — chats need somewhere to run.</p> : null}
      {startErr ? <p className="px-3 pb-2 text-[12px] text-destructive">{startErr}</p> : null}
    </>
  );

  if (err) return <p className="px-6 py-4 text-[13px] text-destructive">{err}</p>;
  if (!sessions)
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="size-4 animate-spin text-ink-muted" />
      </div>
    );
  return (
    <div className="mx-auto max-w-3xl px-4 py-3">
      {header}
      {picker}
      {notices}
      {sessions.length === 0 ? (
        <p className="px-6 py-10 text-center text-[13px] text-ink-muted">No chats with this agent yet. Start one to put it to work.</p>
      ) : (
        sessions.map((s) => (
          <Button key={s.id} type="button" variant="ghost" size="compact" width="full" onClick={() => onOpen(s)}>
            <span className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 text-left">
              <span className="min-w-0">
                <span className={cn("block truncate text-[13px]", s.archivedAt ? "text-ink-muted" : "text-ink")}>{s.title}</span>
                <span className="block truncate font-mono text-[11px] text-ink-muted">
                  {s.runner}:{s.directory} · {s.model}
                </span>
              </span>
              <span className="text-[11px] text-ink-muted">
                {s.parentSessionId ? "subagent · " : ""}
                {s.archivedAt ? "archived · " : ""}
                {ago(s.updatedAt)}
              </span>
            </span>
          </Button>
        ))
      )}
    </div>
  );
}
