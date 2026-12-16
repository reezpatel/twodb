import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button, EmptyState, IconRail, IconRailItem, IconRailSpacer } from "@twodb/blocks";
import { PackagePlus, Settings, RefreshCw, CloudOff, LayoutDashboard } from "lucide-react";
import { AppsPopover } from "./AppsPopover";
import { pluginIcon } from "./pluginIcons";
import "@twodb/blocks/styles.css";
import { OpenApiPage } from "./OpenApiPage";
import { SpacesPage } from "./features/spaces/SpacesPage";
import { StoragePage } from "./features/storage/StoragePage";
import { resetPluginArtifacts } from "./PluginOutlet";
import { PluginStack } from "./PluginStack";
import { PluginSettings } from "./plugins/PluginSettings";
import type { PluginSummary as Plugin, RpcInvocationContext } from "./plugins/types";
import { ConsoleSignIn } from "./ConsoleSignIn";
import { ConsoleUserPopover } from "./ConsoleUserPopover";
import { registerFirstPasskey, signInWithPasskey, authClient } from "./auth";
import { preferencesApi } from "./lib/api";
import { clearPluginCaches, usePwa } from "./pwa";
import { ExtensionAuthorize } from "./ExtensionAuthorize";
import "./styles.css";

type Session = { user: { id: string; name: string; isSuperadmin: boolean }; workspaces: { workspace_id: string; name: string; role: string }[] };

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [active, setActive] = useState("home");
  const [locationKey, setLocationKey] = useState(() => window.location.pathname + window.location.search);
  const [admin, setAdmin] = useState(false);
  const [docs, setDocs] = useState(() => window.location.pathname.replace(/\/+$/, "") === "/openapi");
  /** Built-in console sections that are not plugins: /spaces and /storage. Derived from the URL on every navigation. */
  const builtinSection = (pathname: string): "spaces" | "storage" | null => {
    const path = pathname.replace(/\/+$/, "") || "/";
    return path === "/spaces" ? "spaces" : path === "/storage" || path.startsWith("/storage/") ? "storage" : null;
  };
  const [section, setSection] = useState<"spaces" | "storage" | null>(() => builtinSection(window.location.pathname));
  const [error, setError] = useState("");
  const [source, setSource] = useState("");
  const [installing, setInstalling] = useState(false);
  const [restartingId, setRestartingId] = useState("");
  const [reinstallingId, setReinstallingId] = useState("");
  const [removingId, setRemovingId] = useState("");
  const [lifecycleAction, setLifecycleAction] = useState<"start" | "stop" | null>(null);
  const [workspaceId, setWorkspaceId] = useState("");
  const [notes, setNotes] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [spaces, setSpaces] = useState<any[]>([]);
  /** Selected space ids ([] = all spaces), persisted per-workspace so a reload keeps the scope. */
  const [spaceIds, setSpaceIds] = useState<string[]>([]);
  const [mountedPlugins, setMountedPlugins] = useState<string[]>([]);
  const [spacesReady, setSpacesReady] = useState(false);
  /** First selected space id, kept for the demo form's single-space picker. */
  const spaceId = spaceIds[0] ?? "";
  const setSpaceId = (id: string) => setSpaceIds(id ? [id] : []);
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [email, setEmail] = useState("");
  const pwa = usePwa();
  /** Apps starred as favourites are pinned to the rail; the rest live behind the "All apps" icon. Stored on the server per
   *  user + workspace, so it follows the user across devices. `null` = the user has never starred anything (fresh account, or
   *  the preference failed to load) — every app stays pinned until the first star. */
  const [favorites, setFavorites] = useState<string[] | null>(null);
  const favUserId = session?.user.id ?? "";
  /** Identifies the (user, workspace) in-flight requests belong to; a response for an older scope is discarded. */
  const favScopeRef = useRef("");
  /** Bumped on every local toggle; a late response from an older request must not overwrite a newer local choice. */
  const favMutationId = useRef(0);
  const loadFavorites = useCallback(async () => {
    if (!favUserId || !workspaceId) return;
    const scope = favScopeRef.current;
    const mutation = favMutationId.current;
    const stale = () => scope !== favScopeRef.current || mutation !== favMutationId.current;
    try {
      const response = await preferencesApi.get<string[]>(workspaceId, "sidebar.favoriteApps");
      // A toggle happened, or the user/workspace changed while this was in flight: the response no longer applies.
      if (stale()) return;
      setFavorites(Array.isArray(response.value) ? response.value.filter((id) => typeof id === "string") : null);
    } catch {
      if (stale()) return;
      setFavorites(null); // offline / server unavailable: fall back to pinning everything rather than an empty rail
    }
  }, [favUserId, workspaceId]);
  useEffect(() => {
    favScopeRef.current = favUserId && workspaceId ? `${favUserId}\u0000${workspaceId}` : "";
    favMutationId.current += 1; // anything still in flight for the previous user/workspace is now stale
    setFavorites(null);
    void loadFavorites();
  }, [favUserId, workspaceId, loadFavorites]);
  // Another device may change the list while this tab is in the background; pick that up when the user comes back.
  useEffect(() => {
    if (!favUserId || !workspaceId) return;
    const refetch = () => void loadFavorites();
    window.addEventListener("focus", refetch);
    return () => window.removeEventListener("focus", refetch);
  }, [favUserId, workspaceId, loadFavorites]);
  /** Until the user picks favourites, every app is pinned (the previous behaviour). */
  const favoriteIds = favorites ?? plugins.map((plugin) => plugin.id);
  const toggleFavorite = (id: string) => {
    const next = favoriteIds.includes(id) ? favoriteIds.filter((item) => item !== id) : [...favoriteIds, id];
    setFavorites(next);
    if (!favUserId || !workspaceId) return;
    const scope = favScopeRef.current;
    const mutation = ++favMutationId.current;
    const stale = () => scope !== favScopeRef.current || mutation !== favMutationId.current;
    preferencesApi
      .set(workspaceId, "sidebar.favoriteApps", next)
      .then((response) => {
        if (stale()) return;
        // The server echoes what it persisted; that is the source of truth.
        setFavorites(response.value ?? next);
      })
      .catch(() => {
        if (stale()) return;
        // Keep the UI honest: re-fetch whatever the server actually has (this also resets to "all pinned" if offline).
        favMutationId.current += 1;
        setError("Your sidebar favourites could not be saved. Changes will be lost when you reload.");
        void loadFavorites();
      });
  };

  useEffect(() => {
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (theme) theme.content = "#202a23";
    document.title = "TwoDB Console";
  }, []);

  const installConsole = async () => {
    try {
      return await pwa.install();
    } catch {
      setError("Console installation is not available in this browser.");
      return "unavailable" as const;
    }
  };

  const pwaStatus = (
    <>
      {!pwa.online && (
        <div className="pwa-banner offline" role="status">
          <CloudOff size={16} />
          <span>You’re offline. Live workspace data and changes require a connection.</span>
        </div>
      )}
      {pwa.updateAvailable && (
        <div className="pwa-banner update" role="status">
          <RefreshCw size={16} />
          <span>A new console shell is ready.</span>
          <button onClick={pwa.applyUpdate} disabled={pwa.applyingUpdate}>
            {pwa.applyingUpdate ? "Updating…" : "Reload to update"}
          </button>
        </div>
      )}
    </>
  );
  useEffect(() => {
    fetch("/api/session", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) {
          setError("Sign in with a passkey using the console auth flow.");
          return;
        }
        const s = await r.json();
        setSession(s);
        setWorkspaceId(s.workspaces[0]?.workspace_id ?? "");
      })
      .catch(() => setError("Console is unavailable"));
  }, []);
  const refresh = async () => {
    const p = await fetch("/api/plugins", { credentials: "include" }).then((r) => r.json());
    setPlugins(p.plugins ?? []);
  };
  useEffect(() => {
    if (session) void refresh();
  }, [session]);
  useEffect(() => {
    const update = () => setLocationKey(window.location.pathname + window.location.search);
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  useEffect(() => {
    const path = window.location.pathname.replace(/\/+$/, "") || "/";
    if (path === "/openapi") {
      setDocs(true);
      setAdmin(false);
      setActive("openapi");
      return;
    }
    setDocs(false);
    const builtin = builtinSection(path);
    setSection(builtin);
    if (builtin) {
      setAdmin(false);
      setActive(builtin);
      return;
    }
    if (path === "/settings" || path.startsWith("/settings/")) {
      setAdmin(true);
      setActive("settings");
      return;
    }
    setAdmin(false);
    if (!plugins.length) return;
    if (path === "/") {
      setActive("home");
      return;
    }
    const plugin = plugins
      .filter((candidate) => candidate.ui)
      .map((candidate) => ({ candidate, base: candidate.ui!.route.replace(/\/+$/, "") }))
      .filter(({ base }) => path === base || path.startsWith(`${base}/`))
      .sort((a, b) => b.base.length - a.base.length)[0]?.candidate;
    if (plugin) {
      setAdmin(false);
      setActive(plugin.id);
    }
  }, [plugins, locationKey]);
  const navigateHome = () => {
    window.history.pushState({}, "", "/");
    setDocs(false);
    setSection(null);
    setAdmin(false);
    setActive("home");
    setLocationKey("/");
  };
  const settingsPlugin = () => {
    const match = window.location.pathname.match(/^\/settings\/plugins\/([^/]+)\/?$/);
    if (!match) return undefined;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  };
  /** Opens a built-in section (/spaces, /storage). `search` lets Storage deep-link a prefix or root. */
  const navigateSection = (next: "spaces" | "storage", search = "") => {
    window.history.pushState({}, "", `/${next}${search ? (search.startsWith("?") ? search : `?${search}`) : ""}`);
    setDocs(false);
    setSection(next);
    setAdmin(false);
    setActive(next);
    setLocationKey(window.location.pathname + window.location.search);
  };
  const navigateDocs = () => {
    window.history.pushState({}, "", "/openapi");
    setDocs(true);
    setSection(null);
    setAdmin(false);
    setActive("openapi");
    setLocationKey("/openapi");
  };
  const navigateSettings = (pluginId?: string, view: "plugin" | "install" = "plugin") => {
    const pathname = view === "install" ? "/settings/install" : pluginId ? `/settings/plugins/${encodeURIComponent(pluginId)}` : "/settings/general";
    window.history.pushState({}, "", pathname);
    setDocs(false);
    setSection(null);
    setAdmin(true);
    setActive("settings");
    setLocationKey(pathname);
  };
  const navigatePlugin = (plugin: Plugin, path: string) => {
    if (!plugin.ui || !path.startsWith("/") || path.startsWith("//") || path.includes("\\") || /[\u0000-\u001f]/.test(path)) return;
    const base = plugin.ui.route.replace(/\/+$/, "");
    const target = new URL(path, window.location.origin);
    if (target.origin !== window.location.origin) return;
    const clean = target.pathname.replace(/\/+$/, "");
    const suffix = clean === base ? "" : clean.startsWith(`${base}/`) ? clean.slice(base.length) : clean;
    if (suffix.includes("..")) return;
    window.history.pushState({}, "", `${base}${suffix}${target.search}${target.hash}`);
    setSection(null);
    setAdmin(false);
    setActive(plugin.id);
    setLocationKey(window.location.pathname + window.location.search);
  };
  /** Loads the workspace's Spaces for the shell's pickers. After a mutation (`keepSelection`) the user's current
   *  Space stays selected if it still exists instead of snapping back to the first one. */
  const loadSpaces = async (id: string, keepSelection: boolean) => {
    setSpacesReady(false);
    if (!id) return;
    try {
      const r = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(id)}`, { credentials: "include" }).then((response) => response.json());
      const next: Array<{ id: string; name: string }> = r.spaces ?? [];
      setSpaces(next);
      setSpaceIds((current) => {
        // Restore the persisted scope on first load; afterwards keep the current selection if still valid.
        if (!keepSelection) {
          try {
            const stored = JSON.parse(localStorage.getItem(`twodb.spaceIds.${id}`) ?? "[]") as string[];
            if (Array.isArray(stored)) return stored.filter((sid) => next.some((space) => space.id === sid));
          } catch {
            /* ignore */
          }
        }
        return current.filter((sid) => next.some((space) => space.id === sid));
      });
    } catch {
      /* pickers simply stay empty */
    } finally {
      setSpacesReady(true);
    }
  };
  useEffect(() => {
    void loadSpaces(workspaceId, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);
  useEffect(() => {
    if (!workspaceId) return;
    try {
      localStorage.setItem(`twodb.spaceIds.${workspaceId}`, JSON.stringify(spaceIds));
    } catch {
      /* best-effort */
    }
  }, [workspaceId, spaceIds]);
  const refreshSpaces = useCallback(() => loadSpaces(workspaceId, true), [workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const call = async (pluginId: string, method: string, payload: unknown) => {
    const r = await fetch(`/api/plugins/${pluginId}/${method}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId, spaceIds, allSpaces: spaceIds.length === 0, payload }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error ?? "Plugin call failed");
    return data.value;
  };
  const invokeRpc = async (pluginId: string, method: string, payload: unknown, context: RpcInvocationContext) => {
    const response = await fetch(`/api/plugins/${pluginId}/${method}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: context.workspaceId,
        spaceIds: context.spaceIds,
        allSpaces: context.allSpaces,
        payload,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "Plugin call failed");
    return data.value;
  };
  useEffect(() => {
    setMountedPlugins([]);
  }, [workspaceId, session?.user.id]);
  useEffect(() => {
    if (plugins.some((plugin) => plugin.id === active && plugin.ui) && spacesReady) {
      setMountedPlugins((current) => (current.includes(active) ? current : [...current, active]));
    }
  }, [active, plugins, spacesReady]);
  useEffect(() => {
    if (workspaceId && plugins.some((p) => p.id === "demo"))
      void call("demo", "notes.list", {})
        .then(setNotes)
        .catch((e) => setError(e.message));
  }, [workspaceId, spaceIds, plugins]);

  const createNote = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await call("demo", "notes.create", { title, body, spaceId, attachmentText: body });
      setTitle("");
      setBody("");
      setNotes(await call("demo", "notes.list", {}));
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    setError("");
    const result = await authClient.signOut();
    if (result.error) {
      setError(result.error.message || "Unable to sign out");
      setSigningOut(false);
      return;
    }
    setSession(null);
    setDocs(false);
    setActive("home");
    setSection(null);
    setAdmin(false);
    setWorkspaceId("");
    setPlugins([]);
    setMountedPlugins([]);
    resetPluginArtifacts();
    await clearPluginCaches();
    setSpaces([]);
    setSpaceIds([]);
    setNotes([]);
    setSigningOut(false);
  };

  if (!session)
    return (
      <ConsoleSignIn
        busy={busy}
        error={error}
        email={email}
        online={pwa.online}
        canInstall={pwa.canInstall}
        applyingUpdate={pwa.applyingUpdate}
        updateAvailable={pwa.updateAvailable}
        onEmailChange={setEmail}
        onInstall={() => void installConsole()}
        onApplyUpdate={pwa.applyUpdate}
        onSignIn={async () => {
          setBusy(true);
          setError("");
          try {
            await signInWithPasskey();
            window.location.reload();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Passkey sign-in failed");
          } finally {
            setBusy(false);
          }
        }}
        onRegister={async () => {
          setBusy(true);
          setError("");
          try {
            await registerFirstPasskey(email);
            window.location.reload();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Passkey registration failed");
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  if (window.location.pathname.replace(/\/+$/, "") === "/authorize") return <ExtensionAuthorize session={session} />;
  const canManageApps = session.user.isSuperadmin || session.workspaces.some((item) => ["owner", "admin"].includes(item.role));
  const hasApps = plugins.length > 0;
  return (
    <div className="console-shell">
      {hasApps && (
        <IconRail aria-label="Console navigation" className="console-rail">
          <IconRailItem icon={LayoutDashboard} label="Home" active={!admin && active === "home"} onClick={navigateHome} />
          {plugins
            .filter((plugin) => plugin.ui && favoriteIds.includes(plugin.id))
            .map((plugin) => (
              <IconRailItem
                key={plugin.id}
                icon={pluginIcon(plugin.id)}
                label={plugin.name}
                active={!admin && active === plugin.id}
                onClick={() => navigatePlugin(plugin, plugin.ui?.route ?? "/")}
              />
            ))}
          <AppsPopover
            plugins={plugins}
            favorites={favoriteIds}
            activeId={admin ? "" : active}
            onOpen={(plugin) => navigatePlugin(plugin, plugin.ui?.route ?? "/")}
            onToggleFavorite={toggleFavorite}
          />
          <IconRailSpacer />
          <IconRailItem icon={Settings} label="Settings" active={admin || docs || section !== null} onClick={() => navigateSettings()} />
          <ConsoleUserPopover
            userName={session.user.name}
            workspaceId={workspaceId}
            workspaces={session.workspaces}
            spaces={spaces}
            spaceIds={spaceIds}
            onSpaceChange={setSpaceIds}
            canInstall={pwa.canInstall}
            signingOut={signingOut}
            onWorkspaceChange={setWorkspaceId}
            onInstall={() => void installConsole()}
            onSignOut={() => void signOut()}
            onCreateWorkspace={async (name) => {
              const response = await fetch("/api/workspaces", {
                method: "POST",
                credentials: "include",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ name }),
              });
              const data = await response.json();
              if (!response.ok) throw new Error(data.error ?? "Unable to create workspace");
              const workspace = data.workspace;
              setSession((current) => (current ? { ...current, workspaces: [...current.workspaces, workspace] } : current));
              setWorkspaceId(workspace.workspace_id);
            }}
          />
        </IconRail>
      )}
      <main className="main">
        {pwaStatus}
        {error && (
          <div className="error-banner">
            {error}
            <button onClick={() => setError("")}>Dismiss</button>
          </div>
        )}
        <PluginStack
          plugins={plugins.filter((plugin) => mountedPlugins.includes(plugin.id))}
          active={active}
          hidden={docs || admin || section !== null || !plugins.some((plugin) => plugin.id === active && plugin.ui) || !spacesReady}
          workspaceId={workspaceId}
          spaceIds={spaceIds}
          spaces={spaces}
          userId={session.user.id}
          call={call}
          navigatePlugin={navigatePlugin}
          demo={{ notes, title, body, busy, setTitle, setBody, setSpaceId, createNote }}
        />
        {docs || section || admin ? (
          <PluginSettings
            plugins={plugins}
            plugin={plugins.find((plugin) => plugin.id === settingsPlugin())}
            source={source}
            installing={installing}
            restarting={Boolean(restartingId)}
            reinstalling={Boolean(reinstallingId)}
            removing={Boolean(removingId)}
            lifecycleAction={lifecycleAction}
            busy={busy}
            call={invokeRpc}
            onSourceChange={setSource}
            onSelect={(plugin) => navigateSettings(plugin.id)}
            section={
              ["general", "api-keys", "install"].includes(window.location.pathname.split("/")[2] ?? "") ? window.location.pathname.split("/")[2] : undefined
            }
            workspaceId={workspaceId}
            spaces={spaces}
            workspaces={session.workspaces}
            user={session.user}
            spacesReady={spacesReady}
            onWorkspaceChange={setWorkspaceId}
            pwa={pwa}
            onInstallApp={installConsole}
            onApplyUpdate={pwa.applyUpdate}
            onPackagesChanged={refresh}
            canAdmin={canManageApps}
            builtin={docs ? "openapi" : section}
            builtinContent={
              docs ? (
                <OpenApiPage />
              ) : section === "spaces" ? (
                <SpacesPage
                  key={workspaceId}
                  workspaceId={workspaceId}
                  canManage={session.workspaces.some((item) => item.workspace_id === workspaceId && ["owner", "admin"].includes(item.role))}
                  onChanged={refreshSpaces}
                />
              ) : section === "storage" ? (
                <StoragePage key={workspaceId} workspaceId={workspaceId} isSuperadmin={session.user.isSuperadmin} locationKey={locationKey} />
              ) : null
            }
            onBuiltin={(page) => (page === "openapi" ? navigateDocs() : navigateSection(page))}
            canManageKeys={session.workspaces.some((item) => item.workspace_id === workspaceId && ["owner", "admin"].includes(item.role))}
            onSection={(section) => {
              const pathname = `/settings/${section}`;
              window.history.pushState({}, "", pathname);
              setSection(null);
              setDocs(false);
              setAdmin(true);
              setActive("settings");
              setLocationKey(pathname);
            }}
            onInstall={async () => {
              setInstalling(true);
              setError("");
              try {
                const response = await fetch("/api/admin/plugins/install", {
                  method: "POST",
                  credentials: "include",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ source, trust: "internal" }),
                });
                const body = await response.json();
                if (!response.ok) throw new Error(body.error ?? "Unable to install plugin");
                setSource("");
                await refresh();
                if (body.plugin?.id) navigateSettings(body.plugin.id);
                return true;
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Unable to install plugin");
                return false;
              } finally {
                setInstalling(false);
              }
            }}
            onRemove={async (plugin) => {
              setRemovingId(plugin.id);
              setError("");
              try {
                const response = await fetch(`/api/admin/plugins/${encodeURIComponent(plugin.id)}`, { method: "DELETE", credentials: "include" });
                const body = await response.json();
                if (!response.ok) throw new Error(body.message ?? body.error ?? "Unable to remove plugin");
                setMountedPlugins((current) => current.filter((id) => id !== plugin.id));
                setFavorites((current) => current?.filter((id) => id !== plugin.id) ?? null);
                await refresh();
                navigateSettings();
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Unable to remove plugin");
                throw cause;
              } finally {
                setRemovingId("");
              }
            }}
            onReinstall={async (plugin) => {
              setReinstallingId(plugin.id);
              setError("");
              try {
                const response = await fetch(`/api/admin/plugins/${encodeURIComponent(plugin.id)}/reinstall`, { method: "POST", credentials: "include" });
                const body = await response.json();
                if (!response.ok) throw new Error(body.message ?? body.error ?? "Unable to reinstall plugin");
                await refresh();
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Unable to reinstall plugin");
              } finally {
                setReinstallingId("");
              }
            }}
            onLifecycle={async (plugin, action) => {
              setLifecycleAction(action);
              setError("");
              try {
                const response = await fetch(`/api/admin/plugins/${encodeURIComponent(plugin.id)}/${action}`, { method: "POST", credentials: "include" });
                const body = await response.json();
                if (!response.ok) throw new Error(body.error ?? `Unable to ${action} plugin`);
                await refresh();
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : `Unable to ${action} plugin`);
                throw cause;
              } finally {
                setLifecycleAction(null);
              }
            }}
            onRestart={async (plugin) => {
              setRestartingId(plugin.id);
              setError("");
              try {
                const response = await fetch(`/api/admin/plugins/${encodeURIComponent(plugin.id)}/restart`, { method: "POST", credentials: "include" });
                const body = await response.json();
                if (!response.ok) throw new Error(body.error ?? "Unable to restart plugin");
                await refresh();
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Unable to restart plugin");
              } finally {
                setRestartingId("");
              }
            }}
          />
        ) : (
          !hasApps &&
          !plugins.some((plugin) => plugin.id === active && plugin.ui) && (
            <section className="welcome">
              <EmptyState
                size="fill"
                icon={<PackagePlus />}
                title="No apps configured"
                description={canManageApps ? "Add an app to get started." : "No apps have been configured for this workspace."}
                action={
                  canManageApps ? (
                    <Button onClick={() => navigateSettings(undefined, "install")}>
                      <PackagePlus />
                      Add app
                    </Button>
                  ) : undefined
                }
              />
            </section>
          )
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
