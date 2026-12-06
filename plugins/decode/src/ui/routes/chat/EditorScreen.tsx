import { useCallback, useEffect, useState } from "react";
import { Code2, Download, MonitorX, Loader2 } from "lucide-react";
import { rpc } from "../../lib/decode-client.js";
import { getHost } from "../../lib/host.js";

type EditorState = "starting" | "not_installed" | "installing" | "idle" | "ready" | "unsupported" | "error";

interface EditorStatus {
  state: EditorState;
  bytes?: number;
  total?: number;
  port?: number;
  /** Install/start failure recorded by the server. */
  error?: string;
  directory?: string;
}

/**
 * Editor tab: a code-server instance running on the session's runner, iframed
 * through the console's `/api/plugin-http/decode` proxy (like the legacy app). Not installed → install
 * card (the runner downloads the standalone tarball, no root needed).
 */
export function EditorScreen(props: { sessionId: string }) {
  const [status, setStatus] = useState<EditorStatus>({ state: "starting" });
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await rpc<EditorStatus>("sessions.editor.status.list", { id: props.sessionId }));
    } catch {
      /* offline */
    }
  }, [props.sessionId]);

  useEffect(() => {
    void refresh();
    const t = setInterval(
      () => {
        void refresh();
      },
      status.state === "installing" || status.state === "idle" ? 1500 : 4000,
    );
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh, status.state]);

  // Once idle (installed but not running), auto-start.
  useEffect(() => {
    if (status.state !== "idle") return;
    let cancelled = false;
    void (async () => {
      try {
        const body = await rpc<{ ok?: boolean; directory?: string }>("sessions.editor.start.create", { id: props.sessionId });
        if (body.ok && !cancelled) setStatus({ state: "ready", port: 8443, directory: body.directory });
        else if (!cancelled) setStatus({ state: "error" });
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status.state, props.sessionId]);

  const install = async () => {
    setStatus((s) => ({ ...s, state: "installing" }));
    try {
      await rpc("sessions.editor.install.create", { id: props.sessionId });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (status.state === "ready") {
    const host = getHost();
    const params = new URLSearchParams({ spaceIds: host.spaceIds.join(",") });
    if (status.directory) params.set("folder", status.directory);
    const src = `/api/plugin-http/decode/${encodeURIComponent(host.workspaceId)}/sessions/${encodeURIComponent(props.sessionId)}/editor/?${params}`;
    return <iframe key={props.sessionId} title="VS Code" src={src} className="h-full w-full border-0 bg-background" allow="clipboard-read; clipboard-write" />;
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <Code2 size={28} className="text-ink-muted/50" />
      {status.state === "not_installed" ? (
        <>
          <p className="text-sm font-medium">VS Code Server isn't installed on this runner</p>
          <p className="max-w-sm text-xs text-ink-muted">
            The editor runs on the runner as a local <code>code-server</code> process — downloaded as a standalone tarball (~60MB, no admin rights needed) on
            first use.
          </p>
          <button
            type="button"
            onClick={() => void install()}
            className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[13px] font-medium text-primary-foreground"
          >
            <Download size={13} /> Install on runner
          </button>
        </>
      ) : status.state === "installing" || status.state === "idle" || status.state === "starting" ? (
        <>
          <Loader2 size={20} className="animate-spin text-ink-muted" />
          <p className="text-sm text-ink-muted">{status.state === "installing" ? "Installing code-server…" : "Starting code-server…"}</p>
        </>
      ) : status.state === "unsupported" ? (
        <>
          <MonitorX size={22} className="text-ink-muted/60" />
          <p className="text-sm font-medium">Editor not supported on this runner</p>
          <p className="max-w-sm text-xs text-ink-muted">code-server needs a Linux/macOS runner.</p>
        </>
      ) : (
        <>
          <p className="text-sm font-medium text-destructive">Editor failed to start</p>
          {status.error ? <p className="max-w-md break-all text-xs text-ink-muted">{status.error}</p> : null}
          {error ? <p className="max-w-sm text-xs text-ink-muted">{error}</p> : null}
          <button type="button" onClick={() => void refresh()} className="text-[13px] text-info hover:underline">
            Retry
          </button>
        </>
      )}
    </div>
  );
}
