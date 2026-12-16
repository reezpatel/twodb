import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Field, Input, SegmentedControl, Select } from "@twodb/blocks";
import { ExternalLink, RefreshCw, Settings } from "lucide-react";
import type { Config } from "../sync/types.js";
import type { BoardDto, BookmarkFolderDto } from "../api/contracts.js";
import { inkeepApi } from "../api/client.js";
import { lastSync, openConsole, send, syncSummary, type BackgroundStatus } from "../browser.js";
import { allowConsoleAccess, hasConsolePermission, prepareSignIn, type ConsoleAuthorization, type Identity, type PreparedSignIn } from "../auth/console.js";
import { machineName } from "../machine.js";

export interface ConnectFormProps {
  initialBase?: string;
  onConnected: () => void;
  /** Test and browser integration seam; defaults to the real Chrome identity API. */
  identity?: Identity;
  sendMessage?: typeof send;
  permissions?: Pick<typeof chrome.permissions, "contains" | "request">;
}

export function ConnectForm({ initialBase = "", onConnected, identity = globalThis.chrome?.identity, sendMessage = send, permissions = globalThis.chrome?.permissions }: ConnectFormProps) {
  const [base, setBase] = useState(initialBase);
  const [busy, setBusy] = useState<"sso" | "manual" | "permission" | null>(null);
  const [error, setError] = useState("");
  const [manual, setManual] = useState(false);
  const [prepared, setPrepared] = useState<PreparedSignIn | null>(null);
  const [pendingAuthorization, setPendingAuthorization] = useState<ConsoleAuthorization | null>(null);
  const [workspaceId, setWorkspaceId] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const machine = useState(() => machineName())[0];

  useEffect(() => {
    let active = true;
    setPrepared(null);
    setPendingAuthorization(null);
    if (!base.trim() || manual) return () => { active = false; };
    // Digesting PKCE and reading the redirect happen before the click, not in it.
    void prepareSignIn(base, machine, identity).then((next) => { if (active) setPrepared(next); }).catch((cause) => {
      if (active) { setPrepared(null); setError(cause instanceof Error ? cause.message : String(cause)); }
    });
    return () => { active = false; };
  }, [base, machine, identity, manual]);

  const finish = async (authorization: ConsoleAuthorization) => {
    const result = await sendMessage({ type: "finishSignIn", authorization });
    if (result.needsPermission) { setPendingAuthorization(authorization); return; }
    if (!result.ok) throw new Error(result.error ?? "Unable to connect");
    if (result.state?.lastError) throw new Error(result.state.lastError);
    setPendingAuthorization(null);
    setApiKey("");
    onConnected();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const mode = manual ? "manual" : "sso";
    setBusy(mode);
    setError("");
    try {
      if (manual) {
        const result = await sendMessage({ type: "connectManual", base, apiKey, workspaceId, workspaceName });
        if (!result.ok) throw new Error(result.error ?? "Unable to connect");
        if (result.state?.lastError) throw new Error(result.state.lastError);
        setApiKey("");
        onConnected();
        return;
      }
      if (!prepared) throw new Error("Preparing Console sign-in. Please try again.");
      // The authorization result is single-use. Prepare a fresh PKCE pair if this
      // attempt is cancelled or fails before the worker saves the connection.
      setPrepared(null);
      void prepareSignIn(base, machine, identity).then(setPrepared).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
      // This is the first asynchronous boundary, after launchWebAuthFlow was invoked.
      const authorization = await prepared.launch(identity);
      await finish(authorization);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const allowAccess = async () => {
    if (!pendingAuthorization) return;
    setBusy("permission");
    setError("");
    try {
      await allowConsoleAccess(base, permissions);
      await finish(pendingAuthorization);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(null); }
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <SegmentedControl
        aria-label="Connection method"
        value={manual ? "manual" : "sso"}
        onChange={(value) => {
          setManual(value === "manual");
          setError("");
        }}
        options={[
          { value: "sso", label: "Sign in with Console" },
          { value: "manual", label: "API key" },
        ]}
      />
      <Field label="Console URL" hint="Example: https://console.example.com">
        <Input type="url" required placeholder="https://console.example.com" value={base} onChange={(event) => setBase(event.target.value)} />
      </Field>
      {manual && (
        <>
          <Field label="Workspace ID">
            <Input required value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)} />
          </Field>
          <Field label="Workspace name (optional)">
            <Input value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} />
          </Field>
          <Field label="Inkeep-scoped API key" hint="Create this in Console Settings → API keys. It must be restricted to Inkeep.">
            <Input required type="password" autoComplete="off" value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
          </Field>
        </>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      {pendingAuthorization && !manual && <Alert tone="info">Console authorization succeeded. Allow this extension to reach your Console, then connection and initial sync will finish.</Alert>}
      {pendingAuthorization && !manual
        ? <Button type="button" onClick={() => void allowAccess()} loading={busy === "permission"}>Allow access</Button>
        : <Button type="submit" loading={busy !== null}>{manual ? "Validate and connect" : "Continue to Console"}</Button>}
    </form>
  );
}

type Destination = { kind: "bookmark" | "pin"; id: string };

export function Popup() {
  const [status, setStatus] = useState<BackgroundStatus | null>(null);
  const [folders, setFolders] = useState<BookmarkFolderDto[]>([]);
  const [boards, setBoards] = useState<BoardDto[]>([]);
  const [tab, setTab] = useState<{ title?: string; url?: string }>({});
  const [destination, setDestination] = useState<Destination>({ kind: "bookmark", id: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const load = async () => {
    const next = await send({ type: "status" });
    setStatus(next);
    if (next.config) {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      setTab(active ?? {});
      try {
        const [nextFolders, nextBoards, settings] = await Promise.all([
          inkeepApi.folders(next.config),
          inkeepApi.boards(next.config),
          inkeepApi.settings(next.config),
        ]);
        setFolders(nextFolders);
        setBoards(nextBoards);
        if (settings.defaultBoardId && nextBoards.some((board) => board.id === settings.defaultBoardId))
          setDestination({ kind: "pin", id: settings.defaultBoardId });
        else setDestination({ kind: "bookmark", id: "" });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const config = status?.config;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!config || !tab.url || !/^https?:\/\//.test(tab.url)) return;
    setBusy(true);
    setError("");
    setSaved("");
    try {
      if (destination.kind === "pin") {
        if (!destination.id) throw new Error("Choose a board");
        const pin = await inkeepApi.savePin(config, { url: tab.url, title: tab.title, boardId: destination.id });
        setSaved(`Saved to ${boards.find((board) => board.id === pin.boardId)?.name ?? "board"}`);
      } else {
        const bookmark = await inkeepApi.saveBookmark(config, { url: tab.url, title: tab.title, folderId: destination.id || null });
        setSaved(`Saved to ${folders.find((folder) => folder.id === bookmark.folderId)?.name ?? "Unfiled"}`);
        await send({ type: "syncNow" });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  if (!status) return <p className="p-4 text-sm text-ink-muted">Loading Inkeep…</p>;
  if (!config)
    return (
      <div className="flex flex-col gap-4 p-4">
        <h1 className="text-lg font-semibold text-ink">Inkeep</h1>
        <ConnectForm initialBase={status.lastBase} onConnected={() => void load()} />
      </div>
    );
  return (
    <div className="flex flex-col gap-3 p-4">
      <header className="flex items-center gap-2">
        <h1 className="flex-1 text-lg font-semibold text-ink">Inkeep</h1>
        <Button variant="ghost" size="sm" onClick={() => void openConsole(config.base)}>
          <ExternalLink />
          Open Inkeep
        </Button>
      </header>
      <p className="truncate text-xs text-ink-muted">
        {config.workspaceName} · {config.machine}
      </p>
      {status.state?.lastError ? (
        <Alert tone={/invalid|forbidden|revoked|denied/i.test(status.state.lastError) ? "danger" : "warning"}>{status.state.lastError}</Alert>
      ) : (
        <Alert tone={status.running ? "info" : "success"}>{status.running ? "Syncing…" : `Synced: ${lastSync(status.state!)}`}</Alert>
      )}
      <p className="text-xs text-ink-muted">{status.state ? syncSummary(status.state) : ""}</p>
      <div className="flex items-center justify-between gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            await send({ type: "syncNow" });
            await load();
          }}
        >
          <RefreshCw />
          Sync now
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void chrome.runtime.openOptionsPage()}>
          <Settings />
          Settings
        </Button>
      </div>
      <hr className="border-outline" />
      <form className="flex flex-col gap-3" onSubmit={save}>
        <h2 className="text-sm font-semibold text-ink">Save this page</h2>
        <p className="truncate text-xs text-ink-muted" title={tab.url}>
          {tab.title || tab.url || "No active page"}
        </p>
        <Field label="Save as">
          <Select
            value={`${destination.kind}:${destination.id}`}
            onValueChange={(value) => {
              const [kind, ...id] = value.split(":");
              setDestination({ kind: kind as Destination["kind"], id: id.join(":") });
            }}
            options={[
              {
                label: "Bookmark",
                options: [
                  { value: "bookmark:", label: "Unfiled" },
                  ...folders.filter((folder) => !folder.systemKind).map((folder) => ({ value: `bookmark:${folder.id}`, label: folder.name })),
                ],
              },
              { label: "Pin to board", options: boards.map((board) => ({ value: `pin:${board.id}`, label: board.name })) },
            ]}
          />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        {saved && <Alert tone="success">{saved}</Alert>}
        <Button type="submit" disabled={busy || !tab.url || !/^https?:\/\//.test(tab.url)}>
          {busy ? "Saving…" : "Save page"}
        </Button>
      </form>
    </div>
  );
}
