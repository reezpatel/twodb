import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronRight, Download, Package, Play, RefreshCw, Square, SquareTerminal, Trash2 } from "lucide-react";
import { Badge, Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Textarea } from "@twodb/blocks";
import type { PluginDetails, PluginRpcMethod, PluginSummary, RpcInvoker } from "./types";

export function PluginInfoPage({
  plugin,
  user,
  workspaces,
  workspaceId,
  spaces,
  spacesReady,
  source,
  installing,
  restarting,
  reinstalling,
  removing,
  lifecycleAction,
  busy,
  call,
  onSourceChange,
  onInstall,
  onRestart,
  onReinstall,
  onRemove,
  onLifecycle,
  onWorkspaceChange,
}: {
  plugin: PluginSummary;
  user: { id: string; name: string };
  workspaces: Array<{ workspace_id: string; name: string }>;
  workspaceId: string;
  spaces: Array<{ id: string; name: string }>;
  spacesReady: boolean;
  source: string;
  installing: boolean;
  restarting: boolean;
  reinstalling: boolean;
  removing: boolean;
  lifecycleAction: "start" | "stop" | null;
  busy: boolean;
  call: RpcInvoker;
  onSourceChange: (source: string) => void;
  onInstall: () => Promise<boolean>;
  onRestart: (plugin: PluginSummary) => Promise<void>;
  onReinstall: (plugin: PluginSummary) => Promise<void>;
  onRemove: (plugin: PluginSummary) => Promise<void>;
  onLifecycle: (plugin: PluginSummary, action: "start" | "stop") => Promise<void>;
  onWorkspaceChange: (workspaceId: string) => void;
}) {
  const [details, setDetails] = useState<PluginDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showInstall, setShowInstall] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [openMethod, setOpenMethod] = useState("");
  const [spaceSelection, setSpaceSelection] = useState("all");
  const loadGeneration = useRef(0);

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/plugins/${encodeURIComponent(plugin.id)}`, { credentials: "include" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Unable to load plugin details");
      if (loadGeneration.current === generation) setDetails(body.plugin);
    } catch (cause) {
      if (loadGeneration.current === generation) setError(cause instanceof Error ? cause.message : "Unable to load plugin details");
    } finally {
      if (loadGeneration.current === generation) setLoading(false);
    }
  }, [plugin.id]);

  useEffect(() => {
    setDetails(null);
    setOpenMethod("");
    void load();
    return () => {
      loadGeneration.current++;
    };
  }, [load]);

  const invocationSpaceIds = spaceSelection === "none" || spaceSelection === "all" ? [] : [spaceSelection];
  const contextReady =
    Boolean(workspaceId) && spacesReady && (spaceSelection === "all" || spaceSelection === "none" || spaces.some((space) => space.id === spaceSelection));

  const actionsBusy = restarting || reinstalling || installing || busy || Boolean(lifecycleAction) || removing;
  const isRunning = !["stopped", "failed", "quarantined"].includes(plugin.status);
  const startStop = isRunning ? "stop" : "start";

  return (
    <div className="plugin-info-page">
      <header className="plugin-info-header">
        <div className="plugin-info-heading">
          <span className="plugin-info-icon" aria-hidden>
            <Package size={23} strokeWidth={1.4} />
          </span>
          <div>
            <div className="plugin-info-title-row">
              <h1>{plugin.name}</h1>
              <Badge tone={plugin.status === "active" ? "success" : plugin.status === "failed" || plugin.status === "quarantined" ? "danger" : "neutral"}>
                {plugin.status}
              </Badge>
            </div>
            <p>{details?.description || "Inspect this plugin and invoke its documented RPC surface."}</p>
          </div>
        </div>
        <div className="plugin-header-actions">
          <Button
            variant="secondary"
            disabled={actionsBusy}
            title={isRunning ? "Stop the plugin worker. It will stay stopped until explicitly started or reinstalled." : "Start the installed plugin worker."}
            onClick={() =>
              void onLifecycle(plugin, startStop)
                .then(load)
                .catch(() => undefined)
            }
          >
            {isRunning ? <Square size={13} /> : <Play size={14} />}
            {lifecycleAction === startStop ? (isRunning ? "Stopping…" : "Starting…") : isRunning ? "Stop" : "Start"}
          </Button>
          <Button
            variant="secondary"
            disabled={actionsBusy}
            onClick={() =>
              void onRestart(plugin)
                .then(load)
                .catch(() => undefined)
            }
          >
            <RefreshCw size={14} className={restarting ? "spin" : undefined} />
            {restarting ? "Restarting…" : "Restart"}
          </Button>
          <Button
            variant="secondary"
            disabled={actionsBusy}
            title="Re-read the plugin from its source and install it again as a new release. Data and secrets are kept; a failed reinstall rolls back."
            onClick={() => {
              if (
                !window.confirm(
                  `Reinstall ${plugin.name}?\n\nIt is re-read from its source and started as a new release. Its data and secrets are kept; if the new release fails to start, the current one keeps running.`,
                )
              )
                return;
              void onReinstall(plugin)
                .then(load)
                .catch(() => undefined);
            }}
          >
            <Download size={14} className={reinstalling ? "spin" : undefined} />
            {reinstalling ? "Reinstalling…" : "Reinstall"}
          </Button>
          <Button
            variant="outlineDanger"
            aria-label={`Remove ${plugin.name}`}
            title="Remove plugin"
            disabled={actionsBusy}
            onClick={() => {
              setRemoveError("");
              setConfirmRemove(true);
            }}
          >
            <Trash2 size={14} />
            Remove
          </Button>
        </div>
      </header>

      <Dialog open={confirmRemove} onOpenChange={(open) => !removing && setConfirmRemove(open)}>
        <DialogContent size="sm" showClose={!removing}>
          <DialogHeader>
            <DialogTitle>Remove {plugin.name}?</DialogTitle>
            <DialogDescription>
              This stops the plugin and removes it from the console. Its data and secrets are preserved and will be available if you install the same plugin
              again.
            </DialogDescription>
          </DialogHeader>
          {removeError ? <DialogDescription role="alert">{removeError}</DialogDescription> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary" disabled={removing}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              variant="danger"
              disabled={removing}
              onClick={async () => {
                setRemoveError("");
                try {
                  await onRemove(plugin);
                  setConfirmRemove(false);
                } catch (cause) {
                  setRemoveError(cause instanceof Error ? cause.message : "Unable to remove plugin");
                }
              }}
            >
              <Trash2 size={14} />
              {removing ? "Removing…" : "Remove plugin"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <dl className="plugin-metadata" aria-label="Plugin metadata">
        <div>
          <dt>Plugin ID</dt>
          <dd>{plugin.id}</dd>
        </div>
        <div>
          <dt>Version</dt>
          <dd>v{plugin.version}</dd>
        </div>
        <div>
          <dt>Trust</dt>
          <dd className="capitalize">{details?.trust ?? plugin.trust ?? "—"}</dd>
        </div>
        <div>
          <dt>RPC methods</dt>
          <dd>{loading ? "—" : (details?.rpc.length ?? 0)}</dd>
        </div>
      </dl>

      <section className="rpc-surface" aria-labelledby="rpc-surface-title">
        <div className="rpc-surface-heading">
          <div>
            <h2 id="rpc-surface-title">RPC surface</h2>
            <p>Use this context for the next invocation. The signed-in user is resolved from the authenticated session.</p>
          </div>
          {details?.rpc.length ? <span className="rpc-count">{details.rpc.length} methods</span> : null}
        </div>
        <div className="rpc-context-bar" aria-label="RPC invocation context">
          <label className="rpc-context-field">
            <span>Workspace</span>
            <select
              aria-label="RPC workspace"
              value={workspaceId}
              disabled={actionsBusy}
              onChange={(event) => {
                setSpaceSelection("all");
                onWorkspaceChange(event.target.value);
              }}
            >
              {!workspaceId ? <option value="">Select a workspace</option> : null}
              {workspaces.map((workspace) => (
                <option key={workspace.workspace_id} value={workspace.workspace_id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          </label>
          <label className="rpc-context-field rpc-user-field">
            <span>User</span>
            <select aria-label="RPC user" value={user.id} disabled title={`Signed in as ${user.name}`}>
              <option value={user.id}>{user.name}</option>
            </select>
          </label>
          <label className="rpc-context-field">
            <span>Spaces</span>
            <select
              aria-label="RPC Spaces"
              value={spaceSelection}
              disabled={!spacesReady || actionsBusy}
              onChange={(event) => setSpaceSelection(event.target.value)}
            >
              <option value="all">All Spaces</option>
              <option value="none">No Spaces</option>
              {spaces.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="rpc-context-note">
          {spaceSelection === "all"
            ? "All Spaces in this workspace will be accessible to the plugin."
            : spaceSelection === "none"
              ? "The selected Space filter will be empty; no Space will match."
              : "Only the selected Space will be accessible to the plugin."}
        </p>
        {loading ? (
          <div className="plugin-info-state" role="status">
            <RefreshCw size={17} className="spin" />
            Loading RPC surface…
          </div>
        ) : error ? (
          <div className="plugin-info-state error" role="alert">
            <AlertCircle size={17} />
            <span>{error}</span>
            <Button variant="secondary" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : details?.rpc.length ? (
          <div className="rpc-method-list">
            {details.rpc.map((method, index) => (
              <RpcMethodCard
                key={method.method}
                method={method}
                defaultOpen={index === 0 && details.rpc.length === 1}
                open={openMethod === method.method}
                disabled={!contextReady || actionsBusy || plugin.status !== "active"}
                onToggle={() => setOpenMethod((current) => (current === method.method ? "" : method.method))}
                onInvoke={(payload) =>
                  call(plugin.id, method.method, payload, {
                    workspaceId,
                    userId: user.id,
                    spaceIds: invocationSpaceIds,
                    allSpaces: spaceSelection === "all",
                  })
                }
              />
            ))}
          </div>
        ) : (
          <div className="plugin-info-state">
            <SquareTerminal size={18} />
            <span>No RPC methods are documented in this plugin’s manifest.</span>
          </div>
        )}
      </section>

      <section className="plugin-install-section">
        <button type="button" className="plugin-install-toggle" aria-expanded={showInstall} onClick={() => setShowInstall((current) => !current)}>
          <ChevronRight size={15} className={showInstall ? "rotate-90" : undefined} />
          Install another plugin
        </button>
        {showInstall ? (
          <form
            className="install-row"
            onSubmit={async (event) => {
              event.preventDefault();
              if (await onInstall()) setShowInstall(false);
            }}
          >
            <label className="sr-only" htmlFor="plugin-source">
              Absolute plugin package path
            </label>
            <input
              id="plugin-source"
              aria-label="Plugin package path"
              placeholder="/absolute/path/to/plugin"
              required
              value={source}
              onChange={(event) => onSourceChange(event.target.value)}
            />
            <Button type="submit" disabled={installing || !source.trim()}>
              {installing ? "Installing…" : "Install"}
            </Button>
          </form>
        ) : null}
      </section>
    </div>
  );
}

function RpcMethodCard({
  method,
  open,
  defaultOpen,
  disabled,
  onToggle,
  onInvoke,
}: {
  method: PluginRpcMethod;
  open: boolean;
  defaultOpen: boolean;
  disabled: boolean;
  onToggle: () => void;
  onInvoke: (payload: unknown) => Promise<unknown>;
}) {
  const example = method.example === undefined ? {} : method.example;
  const [payload, setPayload] = useState(() => JSON.stringify(example, null, 2));
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; value: unknown; durationMs: number } | null>(null);
  const [payloadError, setPayloadError] = useState("");
  const invocationGeneration = useRef(0);

  useEffect(
    () => () => {
      invocationGeneration.current++;
    },
    [],
  );

  const invoke = async () => {
    const generation = ++invocationGeneration.current;
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload || "{}");
    } catch (cause) {
      setPayloadError(cause instanceof Error ? cause.message : "Enter valid JSON");
      return;
    }
    setPayloadError("");
    setRunning(true);
    setResult(null);
    const started = performance.now();
    try {
      const value = await onInvoke(parsed);
      if (invocationGeneration.current === generation) setResult({ ok: true, value, durationMs: Math.round(performance.now() - started) });
    } catch (cause) {
      if (invocationGeneration.current === generation)
        setResult({
          ok: false,
          value: cause instanceof Error ? cause.message : "The plugin invocation failed",
          durationMs: Math.round(performance.now() - started),
        });
    } finally {
      if (invocationGeneration.current === generation) setRunning(false);
    }
  };

  return (
    <article className={`rpc-method ${open ? "open" : ""}`}>
      <button type="button" className="rpc-method-trigger" aria-expanded={open} onClick={onToggle}>
        <ChevronRight className={`rpc-method-chevron ${open ? "open" : ""}`} size={16} />
        <span className="rpc-method-copy">
          <code>{method.method}</code>
          <span>{method.description}</span>
        </span>
        <span className="rpc-method-action">{open ? "Close" : "Invoke"}</span>
      </button>
      {open ? (
        <div className="rpc-invocation">
          <div className="rpc-payload-heading">
            <label htmlFor={`rpc-payload-${method.method}`}>Payload</label>
            <span>JSON · sent in the active workspace context</span>
          </div>
          <Textarea
            id={`rpc-payload-${method.method}`}
            aria-label={`Payload for ${method.method}`}
            aria-invalid={Boolean(payloadError)}
            className="rpc-payload-input"
            spellCheck={false}
            value={payload}
            onChange={(event) => {
              setPayload(event.target.value);
              setPayloadError("");
            }}
          />
          {payloadError ? <p className="rpc-validation-error">{payloadError}</p> : null}
          <div className="rpc-invocation-footer">
            <span>Review the payload before running operations with side effects.</span>
            <Button size="sm" disabled={disabled || running} onClick={() => void invoke()}>
              <Play size={13} fill="currentColor" />
              {running ? "Invoking…" : "Invoke RPC"}
            </Button>
          </div>
          {result ? (
            <section className={`rpc-result ${result.ok ? "success" : "error"}`} aria-live="polite" aria-label={`${method.method} result`}>
              <header>
                {result.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                <strong>{result.ok ? "Invocation successful" : "Invocation failed"}</strong>
                <span>{result.durationMs} ms</span>
              </header>
              <pre>{typeof result.value === "string" ? result.value : JSON.stringify(result.value ?? null, null, 2)}</pre>
            </section>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
