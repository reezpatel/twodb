import { useEffect, useState } from "react";
import { InkeepExtensionOptions, type InkeepExtensionBackup, type InkeepExtensionConnectViewProps } from "@twodb/blocks";
import { downloadBackup, openConsole, send, type BackgroundStatus } from "../browser.js";
import { getBackups, type Backup } from "../storage.js";
import { syncDetails } from "../sync-view.js";

// Blocks retains this deprecated controlled-view prop, but disconnected options
// intentionally ignores it. Connection and its side effects live only in the popup.
const popupOnlyConnect: InkeepExtensionConnectViewProps = {
  mode: "oauth",
  base: "",
  apiKey: "",
  oauthPreparation: "empty",
  pendingAuthorization: false,
  busy: null,
  onModeChange: () => undefined,
  onBaseChange: () => undefined,
  onApiKeyChange: () => undefined,
  onSubmit: () => undefined,
  onFinishConnection: () => undefined,
  onCancel: () => undefined,
};

export function Options() {
  const [status, setStatus] = useState<BackgroundStatus | null>(null);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const load = async () => {
    try {
      const [next, nextBackups] = await Promise.all([send({ type: "status" }), getBackups()]);
      setStatus(next);
      setBackups(nextBackups);
      setNow(Date.now());
      if (!next.ok) setError(next.error ?? "Unable to load extension status");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    const listener = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && (changes.state || changes.config)) void load();
    };
    chrome.storage.onChanged.addListener(listener);
    return () => {
      clearInterval(timer);
      chrome.storage.onChanged.removeListener(listener);
    };
  }, []);

  const config = status?.config;
  const backupViews: InkeepExtensionBackup[] = backups.map((backup) => ({
    id: `${backup.at}-${backup.label}`,
    label: backup.label,
    timestampLabel: new Date(backup.at).toLocaleString(),
  }));

  const syncNow = () => {
    setError("");
    void (async () => {
      try {
        const result = await send({ type: "syncNow" });
        if (!result.ok) setError(result.error ?? "Sync failed");
        await load();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
  };

  const changeAutoSync = (enabled: boolean) => {
    setError("");
    void send({ type: "autoSync", value: enabled }).then(
      async (result) => {
        if (!result.ok) setError(result.error ?? "Unable to update automatic sync");
        await load();
      },
      (cause) => {
        setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
  };

  const disconnect = () => {
    setDisconnectBusy(true);
    setError("");
    void (async () => {
      try {
        const result = await send({ type: "signOut" });
        if (!result.ok) throw new Error(result.error ?? "Unable to disconnect");
        setDisconnecting(false);
        await load();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        // Keep worker failures visible inside the open confirmation dialog.
        setDisconnecting(true);
      } finally {
        setDisconnectBusy(false);
      }
    })();
  };

  return (
    <InkeepExtensionOptions
      loading={!status}
      connection={
        config
          ? {
              base: config.base,
              workspaceName: config.workspaceName,
              userName: config.userName,
              machine: config.machine,
            }
          : null
      }
      connect={popupOnlyConnect}
      sync={syncDetails(status ?? { ok: true }, now)}
      autoSync={status?.autoSync ?? true}
      error={error || status?.state?.lastError || undefined}
      backups={backupViews}
      disconnectOpen={disconnecting}
      disconnectBusy={disconnectBusy}
      onSyncNow={syncNow}
      onAutoSyncChange={changeAutoSync}
      onOpenConsole={() => {
        if (config) void openConsole(config.base);
      }}
      onDisconnectOpenChange={setDisconnecting}
      onDisconnect={disconnect}
      onDownloadBackup={(view) => {
        const backup = backups.find((item) => `${item.at}-${item.label}` === view.id);
        if (backup) downloadBackup(backup);
        else setError("This backup is no longer available. Reload and try again.");
      }}
    />
  );
}
