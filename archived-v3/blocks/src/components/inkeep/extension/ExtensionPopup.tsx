import { ExternalLink, RefreshCw, Settings } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Text } from "../../ui/text/text";
import { Select, type SelectGroup } from "../../design-elements/atoms/select/select";
import { InkeepExtensionConnectView, type InkeepExtensionConnectViewProps } from "./ExtensionConnectView";
import type {
  InkeepExtensionBoard,
  InkeepExtensionBookmarkFolder,
  InkeepExtensionConnection,
  InkeepExtensionCurrentPage,
  InkeepExtensionDestination,
  InkeepExtensionSyncDetails,
} from "./extension-types";

export interface InkeepExtensionPopupProps {
  loading?: boolean;
  connection: InkeepExtensionConnection | null;
  connect: InkeepExtensionConnectViewProps;
  sync: InkeepExtensionSyncDetails;
  destinationsLoading?: boolean;
  destinationError?: string;
  folders: InkeepExtensionBookmarkFolder[];
  boards: InkeepExtensionBoard[];
  page: InkeepExtensionCurrentPage;
  destination: InkeepExtensionDestination;
  saving?: boolean;
  error?: string;
  savedMessage?: string;
  onDestinationChange: (destination: InkeepExtensionDestination) => void;
  onSave: () => void;
  onSyncNow: () => void;
  onOpenConsole: () => void;
  onOpenOptions: () => void;
}

/** Controlled Chrome popup composition. The host supplies browser state and performs every action. */
export function InkeepExtensionPopup({
  loading = false,
  connection,
  connect,
  sync,
  destinationsLoading = false,
  destinationError,
  folders,
  boards,
  page,
  destination,
  saving = false,
  error,
  savedMessage,
  onDestinationChange,
  onSave,
  onSyncNow,
  onOpenConsole,
  onOpenOptions,
}: InkeepExtensionPopupProps) {
  if (loading) return <p className="p-4 text-sm text-ink-muted">Loading Inkeep…</p>;
  if (!connection) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <h1 className="text-lg font-semibold text-ink">Inkeep</h1>
        <InkeepExtensionConnectView {...connect} />
      </div>
    );
  }

  const destinationOptions: SelectGroup[] = [
    {
      label: "Bookmark",
      options: [
        { value: "bookmark:", label: "Unfiled" },
        ...folders.filter((folder) => !folder.systemKind).map((folder) => ({ value: `bookmark:${folder.id}`, label: folder.name })),
      ],
    },
    { label: "Pin to board", options: boards.map((board) => ({ value: `pin:${board.id}`, label: board.name })) },
  ];
  const canSave = Boolean(page.url && /^https?:\/\//.test(page.url));

  return (
    <div className="flex flex-col gap-3 p-4">
      <header className="flex items-center gap-2">
        <h1 className="flex-1 text-lg font-semibold text-ink">Inkeep</h1>
        <Button variant="ghost" size="sm" onClick={onOpenConsole}>
          <ExternalLink />
          Open Inkeep
        </Button>
      </header>
      <p className="truncate text-xs text-ink-muted">
        {connection.workspaceName} · {connection.machine}
      </p>
      {sync.status === "error" && sync.error ? (
        <Alert tone={/invalid|forbidden|revoked|denied/i.test(sync.error) ? "danger" : "warning"}>{sync.error}</Alert>
      ) : (
        <Alert tone={sync.status === "syncing" ? "info" : "success"}>{sync.status === "syncing" ? "Syncing…" : `Synced: ${sync.lastSyncLabel}`}</Alert>
      )}
      <p className="text-xs text-ink-muted">{sync.activityLabel}</p>
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant="outline" onClick={onSyncNow}>
          <RefreshCw className={sync.status === "syncing" ? "animate-spin" : undefined} />
          Sync now
        </Button>
        <Button size="sm" variant="ghost" onClick={onOpenOptions}>
          <Settings />
          Settings
        </Button>
      </div>
      <hr className="border-outline" />
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <h2 className="text-sm font-semibold text-ink">Save this page</h2>
        <div className="flex min-w-0 items-center gap-2">
          {page.faviconUrl ? <img src={page.faviconUrl} alt="" className="size-4 shrink-0 rounded-sm" /> : null}
          <p className="min-w-0 flex-1 truncate text-xs text-ink-muted" title={page.url}>
            {page.title || page.url || "No active page"}
          </p>
        </div>
        <div className="grid gap-1">
          <Text variant="caption">Save as</Text>
          <Select
            size="lg"
            value={`${destination.kind}:${destination.id}`}
            disabled={destinationsLoading}
            onValueChange={(value) => {
              const [kind, ...id] = value.split(":");
              if (kind === "bookmark" || kind === "pin") onDestinationChange({ kind, id: id.join(":") });
            }}
            options={destinationOptions}
          />
        </div>
        {destinationsLoading ? <p className="text-xs text-ink-muted">Loading destinations…</p> : null}
        {destinationError ? <Alert tone="danger">{destinationError}</Alert> : null}
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {savedMessage ? <Alert tone="success">{savedMessage}</Alert> : null}
        <Button type="submit" disabled={saving || destinationsLoading || !canSave}>
          {saving ? "Saving…" : "Save page"}
        </Button>
      </form>
    </div>
  );
}
