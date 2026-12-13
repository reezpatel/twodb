import { useMemo, useState } from "react";
import {
  Archive,
  Bot,
  Check,
  FolderPlus,
  LogOut,
  MessageCircle,
  Minus,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Input,
  SESSION_MARKERS,
  SessionMarkerBadge,
  SessionStatusBadge,
  Sidebar as BlocksSidebar,
  SidebarEmpty,
  SidebarRow,
  type SidebarAction,
  type SidebarItem,
  type SidebarSectionData,
} from "@twodb/blocks";
import { artisanClient, type AgentInfo, type DirectoryInfo, type SessionInfo, type SpaceInfo } from "../../../lib/decode-client.js";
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

const MARKER_TONE = { ip: "bg-info", re: "bg-ion-deep", ho: "bg-ink-muted", do: "bg-success", at: "bg-warning" } as const;

/** Decode's combined session menu needs custom actions; SidebarRow supplies shared selection and row styling. */
function SessionNavigationRow({
  session,
  active,
  onOpen,
  onRename,
  onMark,
  onArchive,
  onDelete,
}: {
  session: SessionInfo;
  active: boolean;
  onOpen: () => void;
  onRename: (title: string) => void;
  onMark: (marker: string | null) => void;
  onArchive: (archived: boolean) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const [menuOpen, setMenuOpen] = useState(false);
  const marker = SESSION_MARKERS.find((entry) => entry.id === session.marker);

  const startRename = () => {
    setDraft(session.title);
    setEditing(true);
  };
  const commitRename = () => {
    setEditing(false);
    const title = draft.trim();
    if (title && title !== session.title) onRename(title);
    else setDraft(session.title);
  };

  if (editing) {
    return (
      <Input
        aria-label={`Rename ${session.title}`}
        autoFocus
        size="sm"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commitRename}
        onKeyDown={(event) => {
          if (event.key === "Enter") commitRename();
          if (event.key === "Escape") {
            setDraft(session.title);
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <SidebarRow
      id={session.id}
      label={session.title}
      title={session.title}
      variant="status"
      active={active}
      leading={
        session.status ? (
          <span className="ps-2.5">
            <SessionStatusBadge status={session.status} />
          </span>
        ) : undefined
      }
      meta={marker ? <SessionMarkerBadge marker={marker.id} /> : undefined}
      onSelect={onOpen}
      onDoubleClick={startRename}
      actionsPinned={menuOpen}
      actions={
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <IconButton label="Session options" size="sm" active={menuOpen}>
              <MoreHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44" onCloseAutoFocus={(event) => event.preventDefault()}>
            <DropdownMenuItem onSelect={startRename}>
              <Pencil /> Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Marker</DropdownMenuLabel>
            {SESSION_MARKERS.map((entry) => (
              <DropdownMenuItem key={entry.id} onSelect={() => onMark(session.marker === entry.id ? null : entry.id)}>
                <span className={`size-2.5 shrink-0 rounded-full ${MARKER_TONE[entry.id]}`} />
                <span className="flex-1">
                  {entry.label} — {entry.hint}
                </span>
                {session.marker === entry.id ? <Check className="size-3 text-info" /> : null}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={() => onMark(null)}>
              <Minus /> <span className="flex-1">None</span>
              {!session.marker ? <Check className="size-3 text-info" /> : null}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onArchive(!session.archivedAt)}>
              <Archive /> {session.archivedAt ? "Unarchive" : "Archive"}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    />
  );
}

/** Left sidebar: registered directories as sections, each with a `+` to start a session. */
export function Sidebar(props: SidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [tab, setTabState] = useState<SidebarTab>(() =>
    ["chat", "agents"].includes(localStorage.getItem("decode.sidebar.tab") ?? "") ? (localStorage.getItem("decode.sidebar.tab") as SidebarTab) : "sessions",
  );
  const setTab = (value: SidebarTab) => {
    setTabState(value);
    localStorage.setItem("decode.sidebar.tab", value);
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
    setCollapsed((current) => {
      const next = { ...current, [key]: !current[key] };
      localStorage.setItem("decode.sidebar.collapsed", JSON.stringify(next));
      return next;
    });
  const { width, setWidth } = useResizableWidth("decode.sidebar.left", 256, 180, 480);

  // Sessions run by the directory agent only — sessions with a custom agent live on that agent's Sessions tab.
  const directorySessions = useMemo(() => props.sessions.filter((session) => !session.agentId), [props.sessions]);

  const groups = useMemo<DirGroup[]>(() => {
    const filtered = directorySessions.filter((session) => !!session.archivedAt === archiveMode);

    // Bucket sessions under their registered directory (by runner:path); unmatched → legacy.
    const byPath = new Map(props.directories.map((directory) => [`${directory.runner}:${directory.path}`, directory]));
    const buckets = new Map<string, SessionInfo[]>();
    for (const session of filtered) {
      const key = `${session.runner}:${session.directory}`;
      const list = buckets.get(key) ?? [];
      list.push(session);
      buckets.set(key, list);
    }
    const out: DirGroup[] = [];
    for (const directory of props.directories) {
      const key = `${directory.runner}:${directory.path}`;
      const sessions = buckets.get(key) ?? [];
      if (sessions.length === 0) continue; // hide empty directories
      out.push({ dir: directory, key, label: directory.title, sessions: [...sessions].sort(byMarkerThenRecency) });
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
  const searchable = useMemo(() => [...props.sessions, ...props.chats].filter((session) => !session.archivedAt), [props.sessions, props.chats]);
  const chatGroups = useMemo(() => {
    const shown = props.chats.filter((session) => !!session.archivedAt === archiveMode);
    const known = new Set(props.spaces.map((space) => space.id));
    const result = props.spaces.map((space) => ({
      id: space.id,
      name: space.name,
      chats: shown.filter((chat) => chat.spaceId === space.id).sort(byMarkerThenRecency),
    }));
    const orphans = shown.filter((chat) => !known.has(chat.spaceId)).sort(byMarkerThenRecency); // chats whose space is no longer visible
    if (orphans.length) result.push({ id: "_other", name: "Other", chats: orphans });
    return archiveMode ? result.filter((group) => group.chats.length > 0) : result;
  }, [props.chats, props.spaces, archiveMode]);

  if (props.overlay && !props.open) return null;

  const headerActions: SidebarAction[] =
    tab === "sessions"
      ? [
          { label: "Add directory", icon: <FolderPlus />, onClick: props.onAddDirectory },
          { label: "Search sessions", icon: <Search />, onClick: () => setSearchOpen(true) },
        ]
      : tab === "chat"
        ? []
        : [{ label: "New agent", icon: <Plus />, onClick: props.onNewAgent }];

  const renderRows = (sessions: SessionInfo[]) =>
    sessions.map((session) => (
      <SessionNavigationRow
        key={session.id}
        session={session}
        active={session.id === props.activeSessionId}
        onOpen={() => props.onOpenSession(session)}
        onRename={(title) => void props.onRenameSession(session, title)}
        onMark={(marker) => void props.onMarkSession(session, marker)}
        onArchive={(archived) => void props.onArchiveSession(session, archived)}
        onDelete={() => {
          if (window.confirm(`Delete "${session.title}"?`)) void props.onDeleteSession(session);
        }}
      />
    ));

  const sessionSections: SidebarSectionData[] = groups.map((group) => ({
    id: group.key,
    label: group.label,
    collapsible: true,
    expanded: !collapsed[group.key],
    onExpandedChange: () => toggle(group.key),
    actions: group.dir
      ? [
          { label: `New session in ${group.label}`, icon: <Plus className="size-3.5" />, onClick: () => props.onNewSession(group.dir!) },
          { label: `Edit ${group.label}`, icon: <Pencil className="size-3.5" />, onClick: () => props.onEditDirectory(group.dir!) },
        ]
      : undefined,
    children: renderRows(group.sessions),
    empty: !archiveMode ? "no sessions yet" : undefined,
  }));
  const chatSections: SidebarSectionData[] = chatGroups.map((group) => ({
    id: `chat:${group.id}`,
    label: group.name,
    collapsible: true,
    expanded: !collapsed[`chat:${group.id}`],
    onExpandedChange: () => toggle(`chat:${group.id}`),
    actions:
      group.id !== "_other"
        ? [{ label: `New chat in ${group.name}`, icon: <Plus className="size-3.5" />, onClick: () => props.onNewChat(group.id) }]
        : undefined,
    children: renderRows(group.chats),
    empty: "no chats yet",
  }));

  const sections = tab === "agents" ? agentSections(props) : tab === "chat" ? chatSections : sessionSections;
  const empty =
    tab === "agents" ? (
      <SidebarEmpty
        icon={<Bot />}
        title="No agents yet"
        description="Directory agents appear after the first session in a directory."
        action={
          <Button size="sm" variant="secondary" onClick={props.onNewAgent}>
            New agent
          </Button>
        }
      />
    ) : tab === "chat" ? (
      <SidebarEmpty
        icon={archiveMode ? <Archive /> : <MessageCircle />}
        title={archiveMode ? "Nothing archived" : "No spaces"}
        description={archiveMode ? "Chats you archive will appear here" : "Chats live in a space — none is available to you yet."}
      />
    ) : (
      <SidebarEmpty
        icon={archiveMode ? <Archive /> : <FolderPlus />}
        title={archiveMode ? "Nothing archived" : "No sessions yet"}
        description={archiveMode ? "Sessions you archive will appear here" : "Add a project directory to start a session with an agent."}
        action={
          <Button size="sm" variant="secondary" onClick={archiveMode ? () => setArchiveMode(false) : props.onAddDirectory}>
            {archiveMode ? "Back to sessions" : "Add directory"}
          </Button>
        }
      />
    );

  const footerItems: SidebarItem[] = [
    ...(tab === "sessions" || tab === "chat"
      ? [
          {
            id: "archive",
            icon: <Archive />,
            label: "Archive",
            active: archiveMode,
            badge: archiveMode ? "✓" : undefined,
            rowProps: { title: archiveMode ? "Showing archived sessions — click to show active" : "Show archived sessions" },
            onSelect: () => setArchiveMode((value) => !value),
          },
        ]
      : []),
    { id: "settings", icon: <Settings />, label: "Settings", rowProps: { title: "Settings" }, onSelect: props.onOpenSettings },
    ...(props.onSignOut
      ? [
          {
            id: "sign-out",
            icon: <LogOut />,
            label: "Sign out",
            rowProps: { title: props.userName ? `Sign out ${props.userName}` : "Sign out" },
            onSelect: props.onSignOut,
          },
        ]
      : []),
  ];

  return (
    <>
      <BlocksSidebar
        title={tab === "agents" ? "Agents" : tab === "chat" ? "Chat" : "Sessions"}
        actions={headerActions}
        tabs={SIDEBAR_TABS.map((entry) => ({
          value: entry.id,
          label: entry.label,
          title: entry.label,
          icon: <entry.icon className="size-4" strokeWidth={1.5} />,
        }))}
        activeTab={tab}
        onTabChange={(value) => setTab(value as SidebarTab)}
        iconOnlyTabs
        sections={sections}
        activeId={props.activeSessionId ?? props.activeAgentId}
        footerItems={footerItems}
        empty={empty}
        contentClassName="gap-4"
        mode={props.overlay ? "overlay" : "push"}
        open={props.open ?? true}
        onOpenChange={(open) => {
          if (!open) props.onClose?.();
        }}
        width={width}
        onWidthChange={setWidth}
        minWidth={180}
        maxWidth={480}
      />
      <SessionSearchDialog open={searchOpen} sessions={searchable} agents={props.agents} onClose={() => setSearchOpen(false)} onSelect={props.onOpenSession} />
    </>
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

function markerRank(session: SessionInfo): number {
  return MARKER_RANK.get(String(session.marker)) ?? 0;
}

function byMarkerThenRecency(a: SessionInfo, b: SessionInfo): number {
  const rank = markerRank(a) - markerRank(b);
  return rank !== 0 ? rank : (b.activityAt ?? b.createdAt).localeCompare(a.activityAt ?? a.createdAt);
}

/** Agents grouped by type (custom types first, auto-created directory agents last). */
function agentSections(props: Pick<SidebarProps, "agents" | "activeAgentId" | "onOpenAgent" | "onDeleteAgent">): SidebarSectionData[] {
  const byType = new Map<string, AgentInfo[]>();
  for (const agent of props.agents) {
    if (agent.type === "llm_chat") continue; // the shared chat agent lives in Settings → Chat
    const list = byType.get(agent.type) ?? [];
    list.push(agent);
    byType.set(agent.type, list);
  }
  return [...byType.entries()]
    .sort(([a], [b]) => Number(a === "directory") - Number(b === "directory") || a.localeCompare(b))
    .map(([type, list]) => ({
      id: type,
      label: type.replace(/_/g, " "),
      items: list
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((agent): SidebarItem => ({
          id: agent.id,
          label: agent.name,
          rowProps: { title: agent.description || agent.name },
          trailing: agent.directory ? (
            <span className="max-w-[40%] truncate text-[11px] text-ink-muted/50">{agent.directory.split("/").filter(Boolean).pop()}</span>
          ) : undefined,
          active: agent.id === props.activeAgentId,
          onSelect: () => props.onOpenAgent(agent),
          actions:
            agent.type !== "directory" ? (
              <IconButton
                label="Delete agent"
                size="sm"
                onClick={() => {
                  if (confirm(`Delete agent "${agent.name}"?`)) void props.onDeleteAgent(agent);
                }}
              >
                <Trash2 />
              </IconButton>
            ) : undefined,
        })),
    }));
}

// Re-export for convenience (used by App to refresh alongside sessions).
export { artisanClient };
