import type { SessionInfo } from "@twodb/agent-chat/api";
import { AskDialog, TextDialog, useToasts } from "@twodb/app-kit";
import { DropdownMenuItem, DropdownMenuSeparator } from "@twodb/blocks";
import { Archive, Pencil, Trash2 } from "lucide-react";
import type { Worker } from "../lib/worker.ts";
import { sessionPath, useDo, useGo } from "../parts/context.tsx";
import { TagItems } from "./tags.tsx";

export type SessionAsk = "rename" | "delete";
interface Of {
  worker: Worker;
  of: SessionInfo;
  /** It is open, so its page is left when it goes away. */
  open: boolean;
}
/** What can be done with a session: in the header, and in the list. */
export function SessionMenu({ worker, of: s, open, onAsk }: Of & { onAsk: (dialog: SessionAsk) => void }) {
  const doIt = useDo();
  const go = useGo();
  const { toast } = useToasts();
  const archive = (archived: boolean) => worker.call("worker.session.archive", { session: s.id, archived });
  return (
    <>
      <DropdownMenuItem onSelect={() => onAsk("rename")}>
        <Pencil /> Rename
      </DropdownMenuItem>
      {/* Only the list has them, and a sub-agent is not in it. */}
      {s.parent ? null : (
        <>
          <DropdownMenuSeparator />
          <TagItems worker={worker} of={s} />
          <DropdownMenuSeparator />
        </>
      )}
      {s.parent ? null : (
        <DropdownMenuItem
          onSelect={() =>
            doIt(archive(!s.archived), () => {
              if (s.archived) return;
              toast("Archived", { action: { label: "Undo", run: () => doIt(archive(false)) } });
              if (open) go("");
            })
          }
        >
          <Archive /> {s.archived ? "Take out of the archive" : "Archive"}
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => onAsk("delete")}>
        <Trash2 /> Delete
      </DropdownMenuItem>
    </>
  );
}
export function SessionDialog({ worker, of: s, open, ask, onClose }: Of & { ask: SessionAsk; onClose: () => void }) {
  const go = useGo();
  if (ask === "rename") return <TextDialog title="Rename the session" label="Name" submit="Rename" start={s.title} areas={[]} run={(title) => worker.call("worker.session.rename", { session: s.id, title })} onClose={onClose} />;
  return (
    <AskDialog title="Delete this session?" submit="Delete" areas={[]} run={() => worker.call("worker.session.delete", { session: s.id }).then(() => void (open && go(s.parent ? sessionPath(worker.place.id, s.parent) : "", { replace: true })))} onClose={onClose}>
      The conversation, its notes, jobs and sub-agents are deleted. The files in the folder stay as they are. This cannot be undone.
    </AskDialog>
  );
}
