import { useEffect, useMemo, useState } from "react";
import { Plus, Bot, Settings, LogOut, SquareTerminal, MessageCircle, FolderPlus, Pencil, Search, Archive } from "lucide-react";
import { AgentGroup, SessionGroup, SessionRow, SidebarEmpty, SidebarFrame, SidebarHint, SidebarRow, SidebarScroll, type SessionGroupAction } from "@twodb/blocks";
import {
  artisanClient,
  type AgentInfo,
  type DirectoryInfo,
  type SessionInfo,
  type SpaceInfo,
} from "../../../lib/decode-client.js";
import { SessionSearchDialog } from "./SessionSearchDialog.js";
import { useResizableWidth } from "../../../lib/useResizableWidth.js";

export interface SidebarProps {
  sessions: SessionInfo[];
  directories: DirectoryInfo[];
  activeSessionId: string | null;
  onOpenSession: (session: SessionInfo) => void;
  /** Create a session in a directory without a dialog. */
  onNewSession: (dir: DirectoryInfo) => void;
  /** Open the add/edit-directory dialog. */
  onAddDirectory: () => void;
  onEditDirectory: (dir: DirectoryInfo) => void;
  onRenameSession: (session: SessionInfo, title: string) => Promise<void> | void;
  onArchiveSession: (session: SessionInfo, archived: boolean) => Promise<void> | void;
  /** Set the row's marker badge ("ip" in-progress, "do" done, "at" attention; null clears). */
  onMarkSession: (session: SessionInfo, marker: string | null) => Promise<void> | void;
  onDeleteSession: (session: SessionInfo) => Promise<void> | void;
  /** Footer: Settings opens the settings dialog; Sign out ends the SSO session. */
  onOpenSettings: () => void;
  onSignOut?: () => void;
  /** Below lg the sidebar is a slide-over sheet: `open` shows it, `onClose` dismisses (backdrop / Escape). */
  overlay?: boolean;
  open?: boolean;
  onClose?: () => void;
  userName?: string;
  /** Plain LLM chats (session type llm_chat) — the Chat tab. */
  chats: SessionInfo[];
  /** Spaces — the Chat tab has one section per space, each with its own `+`. */
  spaces: SpaceInfo[];
  onNewChat: (spaceId: string) => void;
  agents: AgentInfo[];
  onNewAgent: () => void;
  onOpenAgent: (agent: AgentInfo) => void;
  activeAgentId: string | null;
  onDeleteAgent: (agent: AgentInfo) => Promise<void> | void;
}

type SidebarTab = "sessions" | "chat" | "agents";
const SIDEBAR_TABS: Array<{ id: SidebarTab; label: string; icon: typeof Bot }> = [
  { id: "sessions", label: "Sessions", icon: SquareTerminal },
  { id: "chat", label: "Chat", icon: MessageCircle },
  { id: "agents", label: "Agents", icon: Bot },
];

interface DirGroup {
  dir: DirectoryInfo | null; // null = legacy sessions with no registered directory
  key: string;
  label: string;
  sessions: SessionInfo[];
}

/** Left sidebar: registered directories as sections, each with a `+` to start a session. */
export function Sidebar(props: SidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [tab, setTabState] = useState<SidebarTab>(() =>
    ["chat", "agents"].includes(localStorage.getItem("decode.sidebar.tab") ?? "")
      ? (localStorage.getItem("decode.sidebar.tab") as SidebarTab)
      : "sessions",
  );
  const setTab = (t: SidebarTab) => {
    setTabState(t);
    localStorage.setItem("decode.sidebar.tab", t);
  };
  const [archiveMode, setArchiveMode] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem("decode.sidebar.collapsed") ?? "{}");
    } catch {
      return {};
    }
  });
  const toggle = (key: string) =>
    setCollapsed((c) => {
      const next = { ...c, [key]: !c[key] };
      localStorage.setItem("decode.sidebar.collapsed", JSON.stringify(next));
      return next;
    });
  const { width, Handle } = useResizableWidth("decode.sidebar.left", 256, 180, 480);

  // Sessions run by the directory agent only — sessions with a custom agent live on that agent's Sessions tab.
  const directorySessions = useMemo(() => props.sessions.filter((s) => !s.agentId), [props.sessions]);

  const groups = useMemo<DirGroup[]>(() => {
    const filtered = directorySessions.filter((s) => !!s.archivedAt === archiveMode);

    // Bucket sessions under their registered directory (by runner:path); unmatched → legacy.
    const byPath = new Map(props.directories.map((d) => [`${d.runner}:${d.path}`, d]));
    const buckets = new Map<string, SessionInfo[]>();
    for (const s of filtered) {
      const key = `${s.runner}:${s.directory}`;
      const list = buckets.get(key) ?? [];
      list.push(s);
      buckets.set(key, list);
    }
    const out: DirGroup[] = [];
    for (const d of props.directories) {
      const key = `${d.runner}:${d.path}`;
      const sessions = buckets.get(key) ?? [];
      if (sessions.length === 0) continue; // hide empty directories
      out.push({ dir: d, key, label: d.title, sessions: [...sessions].sort(byMarkerThenRecency) });
    }
    // Sessions with no registered directory (legacy / ad-hoc paths).
    for (const [key, sessions] of buckets) {
      if (byPath.has(key)) continue;
      const first = sessions[0];
      out.push({ dir: null, key, label: first ? `${first.runner} · ${first.directory}` : key, sessions: [...sessions].sort(byMarkerThenRecency) });
    }
    return out;
  }, [directorySessions, props.directories, archiveMode]);
  // Search covers every session, including those with custom agents.
  const searchable = useMemo(() => [...props.sessions, ...props.chats].filter((s) => !s.archivedAt), [props.sessions, props.chats]);
  const chatGroups = useMemo(() => {
    const shown = props.chats.filter((s) => !!s.archivedAt === archiveMode);
    const known = new Set(props.spaces.map((sp) => sp.id));
    const groups = props.spaces.map((sp) => ({ id: sp.id, name: sp.name, chats: shown.filter((c) => c.spaceId === sp.id).sort(byMarkerThenRecency) }));
    const orphans = shown.filter((c) => !known.has(c.spaceId)).sort(byMarkerThenRecency); // chats whose space is no longer visible
    if (orphans.length) groups.push({ id: "_other", name: "Other", chats: orphans });
    return archiveMode ? groups.filter((g) => g.chats.length > 0) : groups;
  }, [props.chats, props.spaces, archiveMode]);

  useEffect(() => {
    if (!props.overlay || !props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.overlay, props.open, props.onClose]);

  if (props.overlay && !props.open) return null;

  const headerActions: SessionGroupAction[] =
    tab === "sessions"
      ? [
          { label: "Add directory", icon: <FolderPlus />, onClick: props.onAddDirectory },
          { label: "Search sessions", icon: <Search />, onClick: () => setSearchOpen(true) },
        ]
      : tab === "chat"
        ? []
        : [{ label: "New agent", icon: <Plus />, onClick: props.onNewAgent }];

  const renderRow = (s: SessionInfo) => (
    <SessionRow
      key={s.id}
      session={{ id: s.id, title: s.title, status: s.status, marker: s.marker, archived: !!s.archivedAt }}
      active={s.id === props.activeSessionId}
      onOpen={() => props.onOpenSession(s)}
      onRename={(t) => void props.onRenameSession(s, t)}
      onMark={(m) => void props.onMarkSession(s, m)}
      onArchive={(archived) => void props.onArchiveSession(s, archived)}
      onDelete={() => {
        if (window.confirm(`Delete "${s.title}"?`)) void props.onDeleteSession(s);
      }}
    />
  );

  return (
    <SidebarFrame
      title={tab === "agents" ? "Agents" : tab === "chat" ? "Chat" : "Sessions"}
      actions={headerActions}
      tabs={SIDEBAR_TABS.map((t) => ({ value: t.id, label: t.label, icon: <t.icon className="size-4" strokeWidth={1.5} /> }))}
      tab={tab}
      onTabChange={(t) => setTab(t as SidebarTab)}
      overlay={props.overlay}
      width={width}
      onClose={props.onClose}
      footer={
        <>
          {tab === "sessions" || tab === "chat" ? (
            <SidebarRow
              icon={<Archive />}
              label="Archive"
              active={archiveMode}
              badge={archiveMode ? "✓" : undefined}
              title={archiveMode ? "Showing archived sessions — click to show active" : "Show archived sessions"}
              onClick={() => setArchiveMode((v) => !v)}
            />
          ) : null}
          <SidebarRow icon={<Settings />} label="Settings" title="Settings" onClick={props.onOpenSettings} />
          {props.onSignOut ? <SidebarRow icon={<LogOut />} label="Sign out" title={props.userName ? `Sign out ${props.userName}` : "Sign out"} onClick={props.onSignOut} /> : null}
        </>
      }
    >
      <SessionSearchDialog open={searchOpen} sessions={searchable} agents={props.agents} onClose={() => setSearchOpen(false)} onSelect={props.onOpenSession} />
      {tab === "agents" ? <AgentList agents={props.agents} activeId={props.activeAgentId} onEdit={props.onOpenAgent} onNew={props.onNewAgent} onDelete={props.onDeleteAgent} /> : null}
      {tab === "chat" ? (
        <SidebarScroll>
          {chatGroups.map((g) => (
            <SessionGroup
              key={g.id}
              label={g.name}
              collapsed={!!collapsed[`chat:${g.id}`]}
              onToggle={() => toggle(`chat:${g.id}`)}
              actions={g.id !== "_other" ? [{ label: `New chat in ${g.name}`, title: "New chat", icon: <Plus className="size-3.5" />, onClick: () => props.onNewChat(g.id) }] : undefined}
            >
              {g.chats.map(renderRow)}
              {g.chats.length === 0 ? <SidebarHint>no chats yet</SidebarHint> : null}
            </SessionGroup>
          ))}
          {chatGroups.length === 0 ? (
            <SidebarEmpty
              icon={archiveMode ? <Archive /> : <MessageCircle />}
              title={archiveMode ? "Nothing archived" : "No spaces"}
              description={archiveMode ? "Chats you archive will appear here" : "Chats live in a space — none is available to you yet."}
            />
          ) : null}
        </SidebarScroll>
      ) : null}
      <SidebarScroll hidden={tab !== "sessions"}>
        {groups.map((g) => (
          <SessionGroup
            key={g.key}
            label={g.label}
            tooltip={`${g.dir?.runner ?? ""}:${g.dir?.path ?? g.label}`}
            collapsed={!!collapsed[g.key]}
            onToggle={() => toggle(g.key)}
            actions={
              g.dir
                ? [
                    { label: `New session in ${g.label}`, title: "New session", icon: <Plus className="size-3.5" />, onClick: () => props.onNewSession(g.dir!) },
                    { label: `Edit ${g.label}`, title: "Directory settings", icon: <Pencil className="size-3.5" />, onClick: () => props.onEditDirectory(g.dir!) },
                  ]
                : undefined
            }
          >
            {g.sessions.map(renderRow)}
            {g.sessions.length === 0 && !archiveMode ? <SidebarHint>no sessions yet</SidebarHint> : null}
          </SessionGroup>
        ))}
        {groups.length === 0 ? (
          <SidebarEmpty
            icon={archiveMode ? <Archive /> : <FolderPlus />}
            title={archiveMode ? "Nothing archived" : "No sessions yet"}
            description={archiveMode ? "Sessions you archive will appear here" : "Add a project directory to start a session with an agent."}
            actionLabel={archiveMode ? "Back to sessions" : "Add directory"}
            onAction={archiveMode ? () => setArchiveMode(false) : props.onAddDirectory}
          />
        ) : null}
      </SidebarScroll>
    </SidebarFrame>
  );
}

/** Sidebar order within a group: unmarked first (needs triage), then AT, IP, RE, HO — DO sinks to the bottom. Ties keep the latest user message on top. */
const MARKER_RANK = new Map<string, number>([
  ["at", 1],
  ["ip", 2],
  ["re", 3],
  ["ho", 4],
  ["do", 5],
]);

function markerRank(s: SessionInfo): number {
  return MARKER_RANK.get(String(s.marker)) ?? 0;
}

function byMarkerThenRecency(a: SessionInfo, b: SessionInfo): number {
  const r = markerRank(a) - markerRank(b);
  return r !== 0 ? r : (b.activityAt ?? b.createdAt).localeCompare(a.activityAt ?? a.createdAt);
}

/** Agents grouped by type (custom types first, auto-created directory agents last). */
function AgentList(props: {
  agents: AgentInfo[];
  activeId: string | null;
  onEdit: (a: AgentInfo) => void;
  onNew: () => void;
  onDelete: (a: AgentInfo) => Promise<void> | void;
}) {
  const groups = useMemo(() => {
    const by = new Map<string, AgentInfo[]>();
    for (const a of props.agents) {
      if (a.type === "llm_chat") continue; // the shared chat agent lives in Settings → Chat
      const list = by.get(a.type) ?? [];
      list.push(a);
      by.set(a.type, list);
    }
    return [...by.entries()]
      .sort(([a], [b]) => Number(a === "directory") - Number(b === "directory") || a.localeCompare(b))
      .map(([type, list]) => ({ type, list: list.sort((x, y) => x.name.localeCompare(y.name)) }));
  }, [props.agents]);
  const byId = useMemo(() => new Map(props.agents.map((a) => [a.id, a])), [props.agents]);

  return (
    <SidebarScroll>
      {groups.map((g) => (
        <AgentGroup
          key={g.type}
          heading={g.type.replace(/_/g, " ")}
          agents={g.list.map((a) => ({
            id: a.id,
            name: a.name,
            description: a.description,
            hint: a.directory ? a.directory.split("/").filter(Boolean).pop() : undefined,
            deletable: a.type !== "directory",
          }))}
          activeId={props.activeId}
          onOpen={(id) => props.onEdit(byId.get(id)!)}
          onDelete={(id) => {
            const a = byId.get(id)!;
            if (confirm(`Delete agent "${a.name}"?`)) void props.onDelete(a);
          }}
        />
      ))}
      {groups.length === 0 ? (
        <SidebarEmpty icon={<Bot />} title="No agents yet" description="Directory agents appear after the first session in a directory." actionLabel="New agent" onAction={props.onNew} />
      ) : null}
    </SidebarScroll>
  );
}

// Re-export for convenience (used by App to refresh alongside sessions).
export { artisanClient };
