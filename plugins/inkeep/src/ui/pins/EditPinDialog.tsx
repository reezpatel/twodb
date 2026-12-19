import { InkeepConsoleEditPinDialog, type InkeepConsoleEditPinPatch, type InkeepConsoleEditPinValue } from "@twodb/blocks";
import { useEffect, useState } from "react";
import type { Board, Pin } from "../lib/inkeep-client";
import { useInkeep } from "../state/InkeepProvider";
import { useEditPinDialog } from "./hooks/useEditPinDialog";

interface EditPinDialogProps {
  pin: Pin | null;
  boards: Board[];
  onOpenChange: (open: boolean) => void;
  onSave: (id: string, patch: InkeepConsoleEditPinPatch) => Promise<unknown>;
}

/** Edit-pin adapter: preserves the existing pin patch semantics and tag RPC suggestions. */
export function EditPinDialog(props: EditPinDialogProps) {
  const state = useEditPinDialog({ pin: props.pin, onOpenChange: props.onOpenChange, onSave: props.onSave });
  const { client } = useInkeep();
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => {
    if (props.pin) {
      void client
        .listTags()
        .then((tags) => setSuggestions(tags.map((tag) => tag.tag)))
        .catch(() => {});
    }
  }, [props.pin, client]);

  const value: InkeepConsoleEditPinValue = {
    title: state.title,
    description: state.description,
    note: state.note,
    boardId: state.boardId,
    tags: state.tags,
  };

  return (
    <InkeepConsoleEditPinDialog
      open={props.pin !== null}
      sourceUrl={props.pin?.url}
      boards={props.boards}
      value={value}
      tagSuggestions={suggestions}
      busy={state.busy}
      error={state.error}
      onValueChange={(next) => {
        if (next.title !== state.title) state.setTitle(next.title);
        if (next.description !== state.description) state.setDescription(next.description);
        if (next.note !== state.note) state.setNote(next.note);
        if (next.boardId !== state.boardId) state.setBoardId(next.boardId);
        if (next.tags !== state.tags) state.setTags(next.tags);
      }}
      onOpenChange={props.onOpenChange}
      onSave={(patch) => void state.save(patch)}
    />
  );
}
