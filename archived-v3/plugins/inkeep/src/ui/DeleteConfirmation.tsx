import { InkeepConsoleDeleteConfirmation, type InkeepConsoleDeleteTarget } from "@twodb/blocks";
import { useEffect, useState } from "react";
import { useInkeep } from "./state/InkeepProvider";

/** Shared production adapter for pin, bookmark, and nested-folder deletion. */
export function DeleteConfirmation({
  target,
  onOpenChange,
  onDeletePin,
  onDeleteBookmark,
  onDeleteFolder,
}: {
  target: InkeepConsoleDeleteTarget | null;
  onOpenChange: (open: boolean) => void;
  onDeletePin?: (id: string) => Promise<unknown>;
  onDeleteBookmark?: (id: string) => Promise<unknown>;
  onDeleteFolder?: (id: string) => Promise<unknown>;
}) {
  const { client } = useInkeep();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) setError(null);
  }, [target]);

  const confirm = async (next: InkeepConsoleDeleteTarget) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (next.kind === "pin") {
        if (onDeletePin) await onDeletePin(next.id);
        else await client.deletePin(next.id);
      } else if (next.kind === "bookmark") {
        if (onDeleteBookmark) await onDeleteBookmark(next.id);
        else await client.deleteBookmark(next.id);
      } else {
        if (onDeleteFolder) await onDeleteFolder(next.id);
        else await client.deleteBookmarkFolder(next.id);
      }
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <InkeepConsoleDeleteConfirmation
      target={target}
      busy={busy}
      error={error}
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open);
      }}
      onConfirm={(next) => void confirm(next)}
    />
  );
}
