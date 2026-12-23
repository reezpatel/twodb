import { useState } from "react";
import { Button, EmptyState, FormDialog, Input } from "@twodb/blocks";
import { useApp } from "../state/AppProvider";
import { useBoards } from "../hooks/useInkeep";
import { BoardCard } from "../partials/BoardCard";
import { RenameDialog } from "../partials/RenameDialog";
import type { Board } from "../lib/types";

interface BoardsPageProps {
  creating: boolean;
  onCreatingChange: (open: boolean) => void;
}

export function BoardsPage({ creating, onCreatingChange }: BoardsPageProps) {
  const { navigate, toast } = useApp();
  const { boards, error, loading, refresh, create, rename, remove } = useBoards();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Board | null>(null);

  const submit = async () => {
    const n = name.trim();
    if (!n) {
      setFormError("Give the board a name");
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      await create(n, description.trim() || undefined);
      onCreatingChange(false);
      setName("");
      setDescription("");
      toast("Board created", "success");
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not create the board");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="px-4 pb-28">
        {error ? (
          <EmptyState
            title="Could not load boards"
            description={error}
            action={
              <Button variant="secondary" size="sm" onClick={() => void refresh()}>
                Retry
              </Button>
            }
          />
        ) : loading && !boards ? (
          <div className="grid grid-cols-2 gap-3 pt-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="aspect-[4/3] animate-pulse rounded-lg bg-stone" />
            ))}
          </div>
        ) : boards && boards.length === 0 ? (
          <EmptyState
            title="No boards yet"
            description="Create a board to start pinning."
            action={
              <Button size="sm" onClick={() => onCreatingChange(true)}>
                Create board
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 pt-2">
            {(boards ?? []).map((b) => (
              <BoardCard
                key={b.id}
                board={b}
                onOpen={() => navigate({ kind: "board", boardId: b.id })}
                onRename={() => setRenaming(b)}
                onDelete={async () => {
                  await remove(b.id);
                  toast("Board deleted", "info");
                }}
              />
            ))}
          </div>
        )}
      </div>
      <FormDialog
        open={creating}
        onOpenChange={onCreatingChange}
        title="New board"
        description="A board groups pins you save from your phone or the extension."
        submitLabel="Create"
        onSubmit={() => void submit()}
        busy={busy}
        error={formError}
      >
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Name</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Reading list" autoFocus />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Description (optional)</span>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What goes here?" />
          </label>
        </div>
      </FormDialog>
      <RenameDialog
        open={renaming !== null}
        title="Rename board"
        initial={renaming?.name ?? ""}
        onOpenChange={(o) => !o && setRenaming(null)}
        onSubmit={async (n) => {
          if (!renaming) return;
          await rename(renaming.id, n);
          toast("Board renamed", "success");
        }}
      />
    </>
  );
}
