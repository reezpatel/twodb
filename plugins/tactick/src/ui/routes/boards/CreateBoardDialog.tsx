import { useState } from "react";
import { useNavigate } from "react-router";
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Input, Label, SegmentedControl, Select } from "@twodb/blocks";
import { post } from "../../lib/api";
import { useApiMutation, useSpaces } from "../../lib/queries";
import type { Board } from "../../lib/types";

export function derivePrefix(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const prefix = (words.length > 1 ? words.map((w) => w[0]).join("") : name.replace(/[^a-zA-Z0-9]/g, "")).toUpperCase().slice(0, 10);
  return /^[A-Z]/.test(prefix) ? prefix : "";
}

/** Board creation deliberately asks for only a Space, name, and ticket prefix. */
export function CreateBoardDialog({ open, onOpenChange, defaultSpaceId }: { open: boolean; onOpenChange: (o: boolean) => void; defaultSpaceId?: string }) {
  const nav = useNavigate();
  const { data: spaces = [], isLoading: loadingSpaces } = useSpaces();
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [prefixTouched, setPrefixTouched] = useState(false);
  const [spaceId, setSpaceId] = useState(defaultSpaceId ?? "");
  const [mode, setMode] = useState<"task" | "todo">("task");
  const [error, setError] = useState("");
  const selectedSpace = spaceId || spaces[0]?.id || "";
  const validPrefix = /^[A-Z][A-Z0-9]{0,9}$/.test(prefix);

  const create = useApiMutation(() => post<Board>("/boards", { spaceId: selectedSpace, prefix, mode, name: name.trim() }), {
    onSuccess: (board) => {
      onOpenChange(false);
      setName("");
      setPrefix("");
      setPrefixTouched(false);
      nav(`/b/${board.prefix}`);
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create board</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            create.mutate(undefined, { onError: (er) => setError((er as Error).message) });
          }}
        >
          <div>
            <Label>Board type</Label>
            <SegmentedControl
              value={mode}
              onChange={setMode}
              aria-label="Board type"
              options={[
                { value: "task", label: "Task" },
                { value: "todo", label: "Todo" },
              ]}
            />
            <p className="mt-1 text-xs text-ink-muted">{mode === "task" ? "Full workflow, properties and views." : "Simple todos, content and sub-tickets."}</p>
          </div>
          <div>
            <Label>Space</Label>
            <Select
              value={selectedSpace}
              onValueChange={setSpaceId}
              disabled={loadingSpaces || !spaces.length}
              placeholder={loadingSpaces ? "Loading spaces…" : "Select a space"}
              options={spaces.map((s) => ({ value: s.id, label: s.name }))}
            />
          </div>
          <div>
            <Label>Board name</Label>
            <Input
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!prefixTouched) setPrefix(derivePrefix(e.target.value));
              }}
              placeholder="Engineering"
              aria-label="Board name"
              maxLength={120}
              required
            />
          </div>
          <div>
            <Label>Ticket prefix</Label>
            <Input
              value={prefix}
              onChange={(e) => {
                setPrefixTouched(true);
                setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
              }}
              placeholder="ENG"
              aria-label="Ticket prefix"
              maxLength={10}
              aria-describedby="ticket-prefix-hint"
              required
            />
            <p id="ticket-prefix-hint" className="mt-1 text-xs text-ink-muted">
              Used in ticket identifiers, for example {prefix || "ENG"}-1. This cannot be changed later.
            </p>
          </div>
          {!spaces.length && !loadingSpaces ? <p className="text-sm text-destructive">Create a Space in the console before creating a board.</p> : null}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!selectedSpace || !name.trim() || !validPrefix || create.isPending}>
              {create.isPending ? "Creating…" : "Create board"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
