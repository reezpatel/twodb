import { InkeepConsoleCreateBoardDialog, type InkeepConsoleCreateBoardDraft } from "@twodb/blocks";
import { useEffect, useState } from "react";
import { useInkeep } from "../state/InkeepProvider";

const EMPTY_DRAFT: InkeepConsoleCreateBoardDraft = { name: "", description: "" };

/** Production adapter for the controlled Blocks board-creation dialog. */
export function CreateBoardDialog() {
  const tp = useInkeep();
  const [value, setValue] = useState<InkeepConsoleCreateBoardDraft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (tp.createBoardOpen) {
      setValue(EMPTY_DRAFT);
      setError(null);
    }
  }, [tp.createBoardOpen]);

  const create = async (draft: InkeepConsoleCreateBoardDraft) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await tp.createBoard(draft.name, draft.description || undefined);
      tp.setCreateBoardOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <InkeepConsoleCreateBoardDialog
      open={tp.createBoardOpen}
      value={value}
      busy={busy}
      error={error}
      onValueChange={setValue}
      onOpenChange={(open) => {
        if (!busy) tp.setCreateBoardOpen(open);
      }}
      onCreate={(draft) => void create(draft)}
    />
  );
}
