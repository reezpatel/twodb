import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button, cn } from "@twodb/blocks";
import { useBacklinks } from "../../lib/queries.js";
import { useNavigate } from "../../lib/keypad-context.js";
import { RecordIcon } from "../../ui/RecordIcon.js";

/** "Backlinks · n" — pages that mention this one. */
export function Backlinks({ id }: { id: string }) {
  const { data } = useBacklinks(id);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const list = data?.backlinks ?? [];
  if (!list.length) return null;
  return (
    <div className="mt-10 border-t border-outline pt-3">
      <Button type="button" variant="quiet" size="xs" onClick={() => setOpen((o) => !o)} className="gap-1 rounded-md px-0 py-0 text-[13px] font-medium hover:bg-transparent">
        <ChevronRight size={14} className={cn("transition-transform", open && "rotate-90")} />
        Backlinks · {list.length}
      </Button>
      {open ? (
        <div className="mt-2 space-y-1">
          {list.map((b) => (
            <Button key={b.id} type="button" variant="ghost" size="xs" width="full" align="start" onClick={() => navigate(`/${b.id}`)} className="block h-auto rounded-md px-2 py-1.5 text-left font-normal hover:bg-ink/[0.04]">
              <span className="flex items-center gap-1.5 text-[13.5px] font-medium">
                <RecordIcon icon={b.icon} kind={b.kind} size={14} /> {b.title || "Untitled"}
              </span>
              {b.snippet ? <span className="mt-0.5 block truncate pl-5 text-[12.5px] text-ink-muted">{b.snippet}</span> : null}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
