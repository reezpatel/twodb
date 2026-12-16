import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Button, Checkbox, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Input } from "@twodb/blocks";
import { RichTextEditor } from "@twodb/editor";
import { post } from "../../lib/api";
import { useApiMutation } from "../../lib/queries";
import { useBoardCtx } from "../../lib/board-context";
import { AssigneePicker, DateField, LabelsPicker, PriorityPicker, StatusPicker, TypePicker } from "../../components/PropertyPickers";
import type { Priority, Ticket } from "../../lib/types";

export interface TicketDefaults {
  statusId?: string;
  parentId?: string | null;
  assigneeUserId?: string | null;
  priority?: Priority | null;
}

/** Quick-create from the list, a kanban status, or a parent ticket. */
export function CreateTicketDialog({ open, onOpenChange, defaults = {} }: { open: boolean; onOpenChange: (o: boolean) => void; defaults?: TicketDefaults }) {
  const { board, config } = useBoardCtx();
  const nav = useNavigate();
  const firstStatus = config.statuses.find((s) => s.category === "backlog" || s.category === "todo")?.id ?? config.statuses[0]?.id ?? "";
  const blank = () => ({
    title: "",
    description: "",
    statusId: defaults.statusId ?? firstStatus,
    priority: defaults.priority ?? (null as Priority | null),
    assigneeUserId: defaults.assigneeUserId ?? (null as string | null),
    typeId: null as string | null,
    labelIds: [] as string[],
    dueDate: null as string | null,
  });
  const [f, setF] = useState(blank);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setF(blank());
      setError("");
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof ReturnType<typeof blank>>(k: K, v: ReturnType<typeof blank>[K]) => setF((s) => ({ ...s, [k]: v }));
  const create = useApiMutation(
    () =>
      post<Ticket>(`/boards/${board.prefix}/tickets`, {
        ...f,
        parentId: defaults.parentId ?? undefined,
        description: f.description || undefined,
      }),
    {
      onSuccess: (t) => {
        if (more) setF({ ...blank(), statusId: f.statusId });
        else {
          onOpenChange(false);
          nav(`/b/${board.prefix}/t/${t.identifier}`);
        }
      },
    },
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{defaults.parentId ? "New sub-task" : `New ticket in ${board.prefix}`}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            create.mutate(undefined, { onError: (er) => setError((er as Error).message) });
          }}
        >
          <Input autoFocus value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="Ticket title" required />
          <RichTextEditor value={f.description} onChange={(v) => set("description", v)} placeholder="Add a description…" minimal />
          <div className="flex flex-wrap items-center gap-1">
            <StatusPicker value={f.statusId} onChange={(v) => set("statusId", v)} />
            <PriorityPicker value={f.priority} onChange={(v) => set("priority", v)} />
            <AssigneePicker value={f.assigneeUserId} onChange={(v) => set("assigneeUserId", v)} />
            <TypePicker value={f.typeId} onChange={(v) => set("typeId", v)} />
            <LabelsPicker value={f.labelIds} onChange={(v) => set("labelIds", v)} />
            <DateField value={f.dueDate} onChange={(v) => set("dueDate", v)} label="Due date" />
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter className="items-center sm:justify-between">
            <label className="flex items-center gap-2 text-sm text-ink-muted">
              <Checkbox checked={more} onCheckedChange={(v) => setMore(v === true)} />
              Create more
            </label>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!f.title.trim() || create.isPending}>
                Create ticket
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
