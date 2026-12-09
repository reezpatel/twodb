import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Menu, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@twodb/blocks";
import {
  artisanClient,
  type AgentInfo,
  type DirectoryInfo,
  type ModelInfo,
  type McpServerInfo,
  type SessionInfo,
  type SkillInfo,
  type SpaceInfo,
} from "./lib/decode-client.js";
import { WorkspaceProvider, useWorkspaceWs } from "./lib/workspace-ws.js";
import { DecodeProvider, useDecode } from "./lib/decode-context.js";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { Sidebar } from "./routes/shell/partials/Sidebar.js";
import { NewSessionDialog } from "./routes/shell/partials/NewSessionDialog.js";
import { DirectoryDialog } from "./routes/shell/partials/DirectoryDialog.js";
import { isTypingTarget, toggleExpand } from "./routes/chat/hooks/useExpandToggle.js";
import { useTabs } from "./routes/shell/hooks/useTabs.js";
import { useCatalog } from "./routes/shell/hooks/useCatalog.js";
import { SessionScreen } from "./routes/chat/SessionScreen.js";
import { ChatScreen } from "./routes/chat/ChatScreen.js";
import { AgentView, type AgentViewProps } from "./routes/agents/AgentView.js";
import { AgentWizard } from "./routes/agents/partials/AgentWizard.js";
import { SkillView } from "./routes/skills/SkillView.js";
import { SettingsDialog } from "./routes/settings/partials/SettingsDialog.js";
import { useSidebarToggle } from "./routes/shell/hooks/useSidebarToggle.js";
import { McpView } from "./routes/mcp/McpView.js";
import { McpDialog } from "./routes/mcp/partials/McpDialog.js";
import { SkillDialog } from "./routes/skills/partials/SkillDialog.js";
import { ProviderQuotaProvider } from "./lib/provider-quota.js";
import { ErrorBoundary } from "./components/ErrorBoundary.js";

/**
 * Decode shell: sidebar (sessions by directory) + tabbed workspace (one tab
 * per session, all rooms joined on one workspace WS) + agent/skill pages.
 */
export function App({ context }: { context: ConsolePluginContext }) {
  return (
    <div className="decode-plugin">
      <DecodeProvider context={context}>
        <WorkspaceProvider>
          <ProviderQuotaProvider>
            {/* One bad view must not white-page the app. */}
            <ErrorBoundary name="Decode">
              <Shell />
            </ErrorBoundary>
          </ProviderQuotaProvider>
        </WorkspaceProvider>
      </DecodeProvider>
    </div>
  );
}

function Shell() {
  const { navigate: hostNavigate, routePath, route } = useDecode();
  const navigate = useCallback((path: string, _opts?: { replace?: boolean }) => hostNavigate(path), [hostNavigate]);
  const location = { pathname: routePath };
  const { connected } = useWorkspaceWs();
  const catalog = useCatalog();
  const tabs = useTabs();
  const nav = useSidebarToggle("decode.nav-open");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [chats, setChats] = useState<SessionInfo[]>([]);
  const [spaces, setSpaces] = useState<SpaceInfo[]>([]);
  const [directories, setDirectories] = useState<DirectoryInfo[]>([]);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [agentWizard, setAgentWizard] = useState(false);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [skillDialog, setSkillDialog] = useState(false);
  const [mcpServers, setMcpServers] = useState<McpServerInfo[]>([]);
  const [mcpDialog, setMcpDialog] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [dirDialog, setDirDialog] = useState<{ open: boolean; directory?: DirectoryInfo }>({ open: false });
  const [sessionsLoaded, setSessionsLoaded] = useState(false);

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await artisanClient.listSessions({ archived: "include" }));
      setChats(await artisanClient.listSessions({ type: "llm_chat", archived: "include" }));
      setSpaces(await artisanClient.listSpaces());
      setDirectories(await artisanClient.listRegisteredDirectories());
      setAgents(await artisanClient.listAgents());
      setSkills(await artisanClient.listSkills());
      setMcpServers(await artisanClient.listMcpServers());
      setSessionsLoaded(true);
    } catch {
      // offline
    }
  }, []);

  useEffect(() => {
    void refreshSessions();
    const t = setInterval(() => void refreshSessions(), 15_000);
    return () => clearInterval(t);
  }, [refreshSessions]);

  // App-wide O or Cmd/Ctrl+O → expand/collapse all thinking/tool blocks. Bare O is ignored while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.shiftKey || e.altKey || e.key.toLowerCase() !== "o") return;
      const mod = e.metaKey || e.ctrlKey;
      if (!mod && isTypingTarget(e.target)) return;
      e.preventDefault();
      toggleExpand();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // After the first successful load: drop restored tabs for deleted sessions, and
  // reopen the last active session when landing on "/".
  const restoredRef = useRef(false);
  useEffect(() => {
    if (!sessionsLoaded || restoredRef.current) return;
    restoredRef.current = true;
    const valid = new Set([...sessions, ...chats].map((s) => s.id));
    tabs.prune(valid);
    if (location.pathname === "/" && tabs.active && valid.has(tabs.active)) navigate(`/s/${tabs.active}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionsLoaded]);

  // URL → tab (deep links: /s/<id>)
  useEffect(() => {
    const m = location.pathname.match(/^\/s\/([a-z0-9]+)$/i);
    if (m) {
      const id = m[1];
      const s = [...sessions, ...chats].find((x) => x.id === id);
      tabs.open(id, s?.title);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, sessions.length, chats.length]);

  // rename tabs when session titles change
  useEffect(() => {
    for (const s of [...sessions, ...chats]) {
      const tab = tabs.tabs.find((t) => t.sessionId === s.id);
      if (tab && tab.label !== s.title) tabs.rename(s.id, s.title);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, chats]);

  const openSession = (s: SessionInfo) => {
    tabs.open(s.id, s.title);
    navigate(`/s/${s.id}`);
  };

  const createSession = async (input: {
    runner: string;
    directory: string;
    model: string;
    title?: string;
    message?: string;
    directoryId?: string;
    agentId?: string;
    spaceId?: string;
  }) => {
    const s = await artisanClient.createSession(input);
    setNewOpen(false);
    setDirDialog({ open: false });
    await refreshSessions();
    tabs.open(s.id, s.title);
    navigate(`/s/${s.id}`);
    return null;
  };

  /** Chat tab section `+`: a plain llm_chat session in that space; runner/model come from Settings → Chat. */
  const newChat = async (spaceId: string) => {
    const cfg = await artisanClient.getChatAgent().catch(() => null);
    const model = cfg?.model ?? catalog.models[0]?.id;
    if (!model) {
      window.alert("No model available yet — connect a provider in Two Router first.");
      return;
    }
    if (!cfg?.runner) {
      window.alert("Pick a runner for chats in Settings → Chat first.");
      setSettingsOpen(true);
      return;
    }
    try {
      const s = await artisanClient.createSession({ type: "llm_chat", spaceId, model, title: `chat-${Date.now().toString(36).slice(-4)}` });
      await refreshSessions();
      tabs.open(s.id, s.title);
      navigate(`/s/${s.id}`);
    } catch (e) {
      window.alert((e as Error).message);
    }
  };

  /** Directory creation: create the first session immediately with the directory's defaults. */
  const quickCreate = async (dir: DirectoryInfo) => {
    await createSession({
      runner: dir.runner,
      directory: dir.path,
      directoryId: dir.id,
      spaceId: dir.spaceId,
      model: dir.defaultModel ?? catalog.models[0]?.id ?? "",
      title: `session-${Date.now().toString(36).slice(-4)}`,
    });
  };

  // The sheet closes itself after any navigation (opening a session, agent, skill…).
  useEffect(() => {
    if (nav.overlay) nav.setOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  const chatIds = new Set(chats.map((c) => c.id));
  const showTabs = tabs.tabs.length > 0;
  const onSessionRoute = location.pathname === "/" || location.pathname.startsWith("/s/");

  return (
    <div className="flex h-screen overflow-hidden bg-paper text-ink">
      <Sidebar
        overlay={nav.overlay}
        open={nav.open}
        onClose={() => nav.setOpen(false)}
        sessions={sessions}
        chats={chats}
        spaces={spaces}
        onNewChat={(spaceId) => void newChat(spaceId)}
        directories={directories}
        activeSessionId={tabs.active}
        onOpenSession={openSession}
        onNewSession={(dir) => void quickCreate(dir)}
        onAddDirectory={() => setDirDialog({ open: true })}
        onEditDirectory={(dir) => setDirDialog({ open: true, directory: dir })}
        onRenameSession={async (s, title) => {
          await artisanClient.updateSession(s.id, { title });
          tabs.rename(s.id, title);
          await refreshSessions();
        }}
        onArchiveSession={async (s, archived) => {
          await artisanClient.updateSession(s.id, { archived });
          if (archived) tabs.close(s.id);
          await refreshSessions();
        }}
        onMarkSession={async (s, marker) => {
          await artisanClient.updateSession(s.id, { marker });
          await refreshSessions();
        }}
        onDeleteSession={async (s) => {
          await artisanClient.deleteSession(s.id);
          tabs.close(s.id);
          await refreshSessions();
        }}
        skills={skills}
        activeSkillId={location.pathname.match(/^\/skills\/([^/]+)/)?.[1] ?? null}
        mcpServers={mcpServers}
        activeMcpId={location.pathname.match(/^\/mcp\/([^/]+)/)?.[1] ?? null}
        onOpenSettings={() => setSettingsOpen(true)}
        onNewMcp={() => setMcpDialog(true)}
        onOpenMcp={(s) => navigate(`/mcp/${s.id}`)}
        onDeleteMcp={async (s) => {
          await artisanClient.deleteMcpServer(s.id);
          if (location.pathname === `/mcp/${s.id}`) navigate("/");
          await refreshSessions();
        }}
        onNewSkill={() => setSkillDialog(true)}
        onOpenSkill={(s) => navigate(`/skills/${s.id}`)}
        onDeleteSkill={async (s) => {
          await artisanClient.deleteSkill(s.id);
          if (location.pathname === `/skills/${s.id}`) navigate("/");
          await refreshSessions();
        }}
        agents={agents}
        onNewAgent={() => setAgentWizard(true)}
        activeAgentId={location.pathname.match(/^\/agents\/([^/]+)/)?.[1] ?? null}
        onOpenAgent={(a) => navigate(`/agents/${a.id}`)}
        onDeleteAgent={async (a) => {
          await artisanClient.deleteAgent(a.id);
          if (location.pathname === `/agents/${a.id}`) navigate("/");
          await refreshSessions();
        }}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {nav.overlay ? (
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-outline bg-surface px-2">
            <button
              type="button"
              aria-label="Open navigation"
              title="Open navigation"
              className="flex size-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink"
              onClick={() => nav.setOpen(true)}
            >
              <Menu className="size-5" />
            </button>
            {showTabs ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    data-slot="open-tabs-menu"
                    aria-label="Open sessions"
                    className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-left text-[13px] font-medium hover:bg-surface-muted"
                  >
                    <span className="min-w-0 flex-1 truncate">{tabs.tabs.find((t) => t.sessionId === tabs.active)?.label ?? "Decode"}</span>
                    <span className="shrink-0 rounded-full bg-surface-muted px-1.5 text-[11px] text-ink-muted">{tabs.tabs.length}</span>
                    <ChevronDown className="size-3.5 shrink-0 text-ink-muted" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  {tabs.tabs.map((t) => (
                    <DropdownMenuItem
                      key={t.sessionId}
                      className={t.sessionId === tabs.active && onSessionRoute ? "bg-surface-muted" : undefined}
                      onSelect={() => {
                        tabs.setActive(t.sessionId);
                        navigate(`/s/${t.sessionId}`);
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate">{t.label}</span>
                      <button
                        type="button"
                        aria-label={`Close ${t.label}`}
                        className="shrink-0 rounded p-0.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          tabs.close(t.sessionId);
                        }}
                      >
                        <X className="size-3.5" />
                      </button>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">Artisan</span>
            )}
          </div>
        ) : null}
        {showTabs && !nav.overlay ? (
          <div className="flex items-end overflow-x-auto bg-stone" style={{ scrollbarWidth: "none" }}>
            {tabs.tabs.map((t) => (
              <div
                key={t.sessionId}
                className={`group flex w-32 max-w-48 shrink-0 cursor-pointer items-center gap-1.5 rounded-t-sm border border-b-0 px-4 pe-2 py-2 text-[12px] ${
                  t.sessionId === tabs.active && onSessionRoute ? "border-outline bg-paper text-ink" : "text-ink-muted hover:text-ink border-r border-outline"
                }`}
                onClick={() => {
                  tabs.setActive(t.sessionId);
                  navigate(`/s/${t.sessionId}`);
                }}
              >
                <span className="truncate">{t.label}</span>
                <button
                  type="button"
                  className="ml-auto flex size-4 shrink-0 items-center justify-center rounded leading-none opacity-0 hover:bg-surface-muted group-hover:opacity-100"
                  onClick={(e) => {
                    e.stopPropagation();
                    tabs.close(t.sessionId);
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {route.name === "home" ? (
            showTabs && tabs.active ? (
              chatIds.has(tabs.active) ? (
                <ChatScreen key={tabs.active} connected={connected} sessionId={tabs.active} title={tabs.tabs.find((t) => t.sessionId === tabs.active)?.label} />
              ) : (
              <SessionScreen
                connected={connected}
                sessionId={tabs.active}
                onOpenChild={(id) => {
                  tabs.open(id);
                  navigate(`/s/${id}`);
                }}
                title={tabs.tabs.find((t) => t.sessionId === tabs.active)?.label}
              />
              )
            ) : (
              <EmptyState onNew={() => setNewOpen(true)} />
            )
          ) : route.name === "session" ? (
            <ChatViewRoute sessionId={route.sessionId} tabs={tabs} connected={connected} navigate={navigate} isChat={chatIds.has(route.sessionId)} />
          ) : route.name === "agent" ? (
            <AgentRoute
              agentId={route.agentId}
              models={catalog.models}
              directories={directories}
              onStartChat={async (input) => {
                await createSession({ ...input, title: `chat-${Date.now().toString(36).slice(-4)}` });
              }}
              onOpenSession={openSession}
              onChanged={refreshSessions}
            />
          ) : route.name === "skill" ? (
            <SkillView skillId={route.skillId} agents={agents} onChanged={refreshSessions} />
          ) : route.name === "mcp" ? (
            <McpView serverId={route.mcpId} agents={agents} directories={directories} onChanged={refreshSessions} />
          ) : (
            <RedirectHome navigate={navigate} />
          )}
        </div>
      </div>
      {settingsOpen ? <SettingsDialog onClose={() => setSettingsOpen(false)} /> : null}
      {newOpen ? (
        <NewSessionDialog models={catalog.models} runners={catalog.runners} busy={false} onClose={() => setNewOpen(false)} onCreate={createSession} />
      ) : null}
      {mcpDialog ? (
        <McpDialog
          agents={agents}
          directories={directories}
          onClose={() => setMcpDialog(false)}
          onCreated={async (created) => {
            setMcpDialog(false);
            await refreshSessions();
            navigate(`/mcp/${created[0].id}`);
          }}
        />
      ) : null}
      {skillDialog ? (
        <SkillDialog
          agents={agents}
          onClose={() => setSkillDialog(false)}
          onCreated={async (skill) => {
            setSkillDialog(false);
            await refreshSessions();
            navigate(`/skills/${skill.id}`);
          }}
        />
      ) : null}
      {agentWizard ? (
        <AgentWizard
          models={catalog.models}
          onClose={() => setAgentWizard(false)}
          onCreated={async (agent) => {
            setAgentWizard(false);
            await refreshSessions();
            navigate(`/agents/${agent.id}`);
          }}
        />
      ) : null}
      {dirDialog.open ? (
        <DirectoryDialog
          directory={dirDialog.directory}
          models={catalog.models}
          busy={false}
          onClose={() => setDirDialog({ open: false })}
          onSave={async (input) => {
            let dir = dirDialog.directory;
            if (dir) {
              await artisanClient.updateDirectory(dir.id, {
                title: input.title,
                spaceId: input.spaceId,
                defaultModel: input.defaultModel ?? null,
                projectSettings: input.projectSettings,
              });
            } else {
              try {
                dir = await artisanClient.createDirectory(input);
              } catch (error) {
                // A previous attempt may have saved the directory before its
                // first session failed. Resume it rather than duplicating it.
                if (!(error instanceof Error) || !/directory already registered/i.test(error.message)) throw error;
                dir = (await artisanClient.listRegisteredDirectories()).find((item) => item.runner === input.runner && item.path === input.path);
                if (!dir) throw error;
                await artisanClient.updateDirectory(dir.id, {
                  title: input.title,
                  spaceId: input.spaceId,
                  defaultModel: input.defaultModel ?? null,
                  projectSettings: input.projectSettings,
                });
              }
            }
            await refreshSessions();
            // Creating or reconfiguring a directory always creates its default
            // session. Failures stay visible in this dialog instead of being hidden.
            await quickCreate({ ...dir, defaultModel: input.defaultModel ?? null });
            return null;
          }}
        />
      ) : null}
    </div>
  );
}

function RedirectHome(props: { navigate: (path: string, opts?: { replace?: boolean }) => void }) {
  useEffect(() => props.navigate("/", { replace: true }), [props]);
  return null;
}

function AgentRoute(props: {
  agentId: string;
  models: ModelInfo[];
  directories: DirectoryInfo[];
  onStartChat: AgentViewProps["onStartChat"];
  onOpenSession: (s: SessionInfo) => void;
  onChanged: () => void | Promise<void>;
}) {
  return (
    <AgentView
      agentId={props.agentId}
      models={props.models}
      directories={props.directories}
      onStartChat={props.onStartChat}
      onOpenSession={props.onOpenSession}
      onChanged={props.onChanged}
    />
  );
}

function ChatViewRoute(props: { sessionId: string; tabs: ReturnType<typeof useTabs>; connected: boolean; navigate: (path: string) => void; isChat: boolean }) {
  const { sessionId } = props;
  const found = props.tabs.tabs.some((t) => t.sessionId === sessionId);
  useEffect(() => {
    if (!found) props.tabs.open(sessionId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, found]);
  if (props.isChat) return <ChatScreen key={sessionId} connected={props.connected} sessionId={sessionId} title={props.tabs.tabs.find((t) => t.sessionId === sessionId)?.label} />;
  return (
    <SessionScreen
      key={sessionId}
      connected={props.connected}
      sessionId={sessionId}
      onOpenChild={(id) => {
        props.tabs.open(id);
        props.navigate(`/s/${id}`);
      }}
      title={undefined}
    />
  );
}

function EmptyState(props: { onNew: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-ink-muted">
      <p className="text-[15px]">No session open</p>
      <p className="max-w-sm text-center text-[12px]">
        Pick a runner directory to start a coding session — every session keeps its own context, tools, and plan.
      </p>
      <button type="button" className="rounded-md border border-outline px-3 py-1.5 text-[13px] hover:text-ink" onClick={props.onNew}>
        New session
      </button>
    </div>
  );
}
