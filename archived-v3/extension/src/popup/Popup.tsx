import { useEffect, useState } from "react";
import {
  InkeepExtensionConnectView,
  InkeepExtensionPopup,
  type InkeepExtensionConnectViewProps,
  type InkeepExtensionCurrentPage,
  type InkeepExtensionDestination,
} from "@twodb/blocks";
import type { BoardDto, BookmarkFolderDto } from "../api/contracts.js";
import { inkeepApi } from "../api/client.js";
import { openConsole, send, type BackgroundStatus } from "../browser.js";
import { useConnectionController, type ConnectFormProps } from "../connection.js";
import { syncDetails } from "../sync-view.js";

export type { ConnectFormProps } from "../connection.js";

/** Controlled connection adapter retained as a public seam for popup and OAuth tests. */
export function ConnectForm(props: ConnectFormProps) {
  const controller = useConnectionController(props);
  const { submit, finishConnection, ...view } = controller;
  const connect: InkeepExtensionConnectViewProps = {
    ...view,
    onSubmit: submit,
    onFinishConnection: finishConnection,
  };
  return <InkeepExtensionConnectView {...connect} />;
}

export function Popup() {
  const [status, setStatus] = useState<BackgroundStatus | null>(null);
  const [folders, setFolders] = useState<BookmarkFolderDto[]>([]);
  const [boards, setBoards] = useState<BoardDto[]>([]);
  const [tab, setTab] = useState<InkeepExtensionCurrentPage>({});
  const [destination, setDestination] = useState<InkeepExtensionDestination>({ kind: "bookmark", id: "" });
  const [destinationsLoading, setDestinationsLoading] = useState(false);
  const [destinationError, setDestinationError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  const load = async () => {
    try {
      const next = await send({ type: "status" });
      setStatus(next);
      setError(next.ok ? "" : (next.error ?? "Unable to load extension status"));
      if (!next.config) return;

      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      setTab({
        title: active?.title,
        url: active?.url,
        faviconUrl: active?.favIconUrl,
      });
      setDestinationsLoading(true);
      setDestinationError("");
      try {
        const [nextFolders, nextBoards, settings] = await Promise.all([
          inkeepApi.folders(next.config),
          inkeepApi.boards(next.config),
          inkeepApi.settings(next.config),
        ]);
        setFolders(nextFolders);
        setBoards(nextBoards);
        if (settings.defaultBoardId && nextBoards.some((board) => board.id === settings.defaultBoardId)) {
          setDestination({ kind: "pin", id: settings.defaultBoardId });
        } else {
          setDestination({ kind: "bookmark", id: "" });
        }
      } catch (cause) {
        setDestinationError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setDestinationsLoading(false);
      }
    } catch (cause) {
      setStatus({ ok: false });
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDestinationsLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const config = status?.config;
  const controller = useConnectionController({
    initialBase: status?.pendingAuthorization?.base || status?.lastBase,
    initialPendingAuthorization: Boolean(status?.pendingAuthorization),
    onConnected: () => void load(),
  });
  const { submit, finishConnection, ...connectState } = controller;

  const save = () => {
    if (!config || !tab.url || !/^https?:\/\//.test(tab.url)) return;
    setBusy(true);
    setError("");
    setSaved("");
    void (async () => {
      try {
        if (destination.kind === "pin") {
          if (!destination.id) throw new Error("Choose a board");
          const pin = await inkeepApi.savePin(config, { url: tab.url!, title: tab.title, boardId: destination.id });
          setSaved(`Saved to ${boards.find((board) => board.id === pin.boardId)?.name ?? "board"}`);
        } else {
          const bookmark = await inkeepApi.saveBookmark(config, { url: tab.url!, title: tab.title, folderId: destination.id || null });
          setSaved(`Saved to ${folders.find((folder) => folder.id === bookmark.folderId)?.name ?? "Unfiled"}`);
          const result = await send({ type: "syncNow" });
          if (!result.ok) throw new Error(result.error ?? "Bookmark saved, but sync failed");
          setStatus((current) => (current ? { ...current, ...result } : current));
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusy(false);
      }
    })();
  };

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

  return (
    <InkeepExtensionPopup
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
      connect={{
        ...connectState,
        onSubmit: submit,
        onFinishConnection: finishConnection,
      }}
      sync={syncDetails(status ?? { ok: true })}
      folders={folders}
      boards={boards}
      page={tab}
      destination={destination}
      destinationsLoading={destinationsLoading}
      destinationError={destinationError || undefined}
      saving={busy}
      error={error || undefined}
      savedMessage={saved || undefined}
      onDestinationChange={(next) => {
        setDestination(next);
        setSaved("");
        setError("");
      }}
      onSave={save}
      onSyncNow={syncNow}
      onOpenConsole={() => {
        if (config) void openConsole(config.base);
      }}
      onOpenOptions={() => void chrome.runtime.openOptionsPage()}
    />
  );
}
