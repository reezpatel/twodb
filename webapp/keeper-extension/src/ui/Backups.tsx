import { Button } from "@twodb/blocks";
import { useState } from "react";
import { message } from "../messages";
import type { KeeperState } from "../state";
import { downloadBackup } from "../sync/backup";
import { Empty } from "./Common";
import { formatTime } from "./useKeeper";

export function Backups({ state }: { state: KeeperState }): React.JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const download = (id: string): void => {
    const backup = state.backups.find((item) => item.id === id);
    if (!backup) return;
    try {
      const file = downloadBackup(state, backup);
      const url = URL.createObjectURL(file.blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = file.filename; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError("The backup could not be downloaded. It remains in extension storage."); }
  };
  return <section className="keeper-section"><h2>Safety backups</h2><p className="keeper-muted">Complete selected-root snapshots are kept only in extension-local storage. The last five are retained. They contain private URLs and are not end-to-end encrypted.</p><p className="keeper-muted">Download before using Keeper’s reviewed import/recovery flow. Backups are never automatically merged by URL.</p>{error ? <p className="keeper-error">{error}</p> : null}{state.backups.length === 0 ? <Empty>No backups yet. First sync requires a durable backup before reconciliation.</Empty> : null}{[...state.backups].reverse().map((backup) => <div className="keeper-backup" key={backup.id}><div><strong>{backup.reason.replaceAll("-", " ")}</strong><div className="keeper-muted">{formatTime(backup.created_at)} · {backup.trees.length} root{backup.trees.length === 1 ? "" : "s"} · SHA-256 {backup.checksum.slice(0, 12)}…</div></div><Button size="sm" variant="secondary" onClick={() => download(backup.id)}>Download</Button></div>)}</section>;
}
export async function resetWithConfirmation(): Promise<void> {
  if (!window.confirm("Delete Keeper’s local mappings, drafts, pairing data, and all safety backups? Chrome bookmarks and the Keeper library are not deleted.")) return;
  if (!window.confirm("This cannot be undone. Download any backups you need, then confirm local reset.")) return;
  await message({ type: "reset" });
}
