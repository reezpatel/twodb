import { ArrowDownToLine, ArrowUpFromLine, Bookmark, Download, ExternalLink, GitCompareArrows, LogOut, RefreshCw } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { MenuButton } from "../../design-elements/atoms/menu-button/menu-button";
import { Switch } from "../../design-elements/atoms/switch/switch";
import { DropdownMenuItem, DropdownMenuSeparator } from "../../ui/dropdown-menu/dropdown-menu";
import { FormDialog } from "../../ui/form-dialog/form-dialog";
import { Text } from "../../ui/text/text";
import { EmptyStateBlock } from "../../design-elements/compounds/empty-state/empty-state";
import type { InkeepExtensionConnectViewProps } from "./ExtensionConnectView";
import type { InkeepExtensionBackup, InkeepExtensionConnection, InkeepExtensionSyncDetails } from "./extension-types";

export interface InkeepExtensionOptionsProps {
  loading?: boolean;
  connection: InkeepExtensionConnection | null;
  /** @deprecated Connection is initiated from the extension popup; retained for controlled-view compatibility. */
  connect: InkeepExtensionConnectViewProps;
  sync: InkeepExtensionSyncDetails;
  autoSync: boolean;
  error?: string;
  backups: InkeepExtensionBackup[];
  disconnectOpen: boolean;
  disconnectBusy?: boolean;
  onSyncNow: () => void;
  onAutoSyncChange: (enabled: boolean) => void;
  onOpenConsole: () => void;
  onDisconnectOpenChange: (open: boolean) => void;
  onDisconnect: () => void;
  onDownloadBackup: (backup: InkeepExtensionBackup) => void;
}

/** Controlled full-page options UI. Browser storage, sync, downloads, and disconnection stay in the host. */
export function InkeepExtensionOptions({
  loading = false,
  connection,
  sync,
  autoSync,
  error,
  backups,
  disconnectOpen,
  disconnectBusy = false,
  onSyncNow,
  onAutoSyncChange,
  onOpenConsole,
  onDisconnectOpenChange,
  onDisconnect,
  onDownloadBackup,
}: InkeepExtensionOptionsProps) {
  if (loading) return <p className="p-8 text-ink-muted">Loading connection…</p>;
  if (!connection) {
    return (
      <EmptyStateBlock
        width="full"
        icon={<Bookmark />}
        title="Connect to Inkeep"
        description="Use the Inkeep extension popup to connect this browser. Return here after connecting to manage sync and safety backups."
        className="min-h-svh"
      />
    );
  }

  const activity = {
    received: Number(sync.activityLabel.match(/(\d+)\s+received/i)?.[1] ?? 0),
    sent: Number(sync.activityLabel.match(/(\d+)\s+sent/i)?.[1] ?? 0),
    conflicts: Number(sync.activityLabel.match(/(\d+)\s+conflicts?/i)?.[1] ?? 0),
  };

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-3xl flex-col gap-5 bg-paper p-6 font-sans">
      <header className="flex items-start justify-between gap-4">
        <div>
          <Text as="h1" variant="title" weight="medium">
            Inkeep bookmark sync
          </Text>
          <Text variant="muted" className="mt-1">
            Two-way sync between Chrome and your Inkeep workspace.
          </Text>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <MenuButton
            trigger="split"
            variant="secondary"
            size="md"
            icon={<RefreshCw className={sync.status === "syncing" ? "animate-spin" : undefined} />}
            disabled={sync.status === "syncing"}
            onAction={onSyncNow}
            aria-label="Sync options"
            items={[]}
            menuContent={
              <>
                <DropdownMenuItem onSelect={(event) => event.preventDefault()}>
                  <label className="flex w-full cursor-pointer items-center justify-between gap-6">
                    <span className="text-ink">Sync automatically</span>
                    <Switch checked={autoSync} onCheckedChange={onAutoSyncChange} />
                  </label>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onOpenConsole}>
                  <ExternalLink />
                  Manage Bookmarks
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onDisconnectOpenChange(true)}>
                  <LogOut />
                  Log out
                </DropdownMenuItem>
              </>
            }
          >
            {sync.status === "syncing" ? "Syncing…" : "Sync now"}
          </MenuButton>
          <Text variant="hint" className="text-right" title={sync.lastSyncLabel}>
            Last synced {sync.lastSyncRelative ?? sync.lastSyncLabel}
          </Text>
        </div>
      </header>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex flex-wrap gap-2" aria-label="Sync activity">
        <Badge icon={<ArrowDownToLine />} tone="success" shape="pill">
          {activity.received} Received
        </Badge>
        <Badge icon={<ArrowUpFromLine />} tone="info" shape="pill">
          {activity.sent} Sent
        </Badge>
        <Badge icon={<GitCompareArrows />} tone={activity.conflicts ? "warning" : "neutral"} shape="pill">
          {activity.conflicts} {activity.conflicts === 1 ? "Conflict" : "Conflicts"}
        </Badge>
      </div>
      <section className="border-t border-outline pt-5">
        <Text as="h2" variant="heading" weight="medium">
          Safety backups
        </Text>
        <Text variant="muted" weight="light" className="mt-1">
          The last five JSON exports taken before first sync or large remote deletions.
        </Text>
        <div className="mt-4 flex flex-col gap-3">
          {backups.length ? (
            backups.map((backup) => (
              <div key={backup.id} className="flex items-center gap-3 rounded-sm bg-elevation-4 p-4 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ink">{backup.label}</div>
                  <div className="mt-1 text-xs text-ink-muted">{backup.timestampLabel}</div>
                </div>
                <Button variant="ghost" size="iconSm" aria-label={`Download ${backup.label}`} title="Download backup" onClick={() => onDownloadBackup(backup)}>
                  <Download />
                </Button>
              </div>
            ))
          ) : (
            <p className="text-sm text-ink-muted">No backups yet.</p>
          )}
        </div>
      </section>
      <FormDialog
        open={disconnectOpen}
        onOpenChange={onDisconnectOpenChange}
        title="Disconnect this browser?"
        description="Bookmarks on this device stay as they are. Sync will stop; the API key remains in Console until you revoke it."
        submitLabel="Disconnect"
        busy={disconnectBusy}
        onSubmit={onDisconnect}
      >
        <p className="text-sm text-ink-muted">You can reconnect later with Console sign-in or a new scoped API key.</p>
      </FormDialog>
    </main>
  );
}
