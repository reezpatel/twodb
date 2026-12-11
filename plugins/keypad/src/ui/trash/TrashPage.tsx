import { Button, IconButton } from "@twodb/blocks";
import { RotateCcw, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { useGarden, useTrash } from "../lib/queries.js";
import { useKeypad, useNavigate } from "../lib/keypad-context.js";
import { relativeTime } from "../lib/format.js";
import { RecordIcon } from "../ui/RecordIcon.js";
import { HeaderBar } from "../shell/partials/HeaderBar.js";
import { spacePath } from "../lib/host-router.js";

/**
 * One trash for every Space in scope (`/trash`), or a single Space's (`/space/:spaceId/trash`). Records never
 * move across Spaces, so each item says which Space it came from.
 */
export function TrashPage({ spaceId }: { spaceId?: string }) {
  const { spaces } = useKeypad();
  const spaceIds = useMemo(() => (spaceId ? [spaceId] : spaces.map((s) => s.id)), [spaceId, spaces]);
  const { data, isLoading } = useTrash(spaceIds);
  const garden = useGarden();
  const navigate = useNavigate();
  const items = data?.items ?? [];
  const bySpace = spaceId ? null : [...new Set(items.map((it) => it.spaceId))];
  const row = (it: (typeof items)[number]) => (
    <div key={it.id} className="group flex items-center gap-3 border-b border-outline/70 px-2 py-2.5 hover:bg-ink/[0.02]">
      <Button type="button" variant="ghost" size="xs" align="start" onClick={() => navigate(`/${it.id}`)} className="min-w-0 flex-1 justify-start gap-2 rounded-none px-0 py-0 text-left hover:bg-transparent">
        <RecordIcon icon={it.icon} kind={it.kind} size={16} />
        <span className="truncate text-[14px] font-medium">{it.title || "Untitled"}</span>
        {it.parentTitle ? <span className="truncate text-[12.5px] text-ink-muted">in {it.parentTitle}</span> : null}
      </Button>
      <span className="text-[12px] text-ink-muted">{relativeTime(it.deletedAt)}</span>
      <IconButton label="Restore" onClick={() => void garden.restore(it.id)}>
        <RotateCcw size={15} />
      </IconButton>
      <IconButton label="Delete forever" onClick={() => window.confirm(`Permanently delete “${it.title || "Untitled"}”?`) && void garden.deleteForever(it.id)}>
        <Trash2 size={15} />
      </IconButton>
    </div>
  );
  return (
    <div className="flex h-full flex-col">
      <HeaderBar title="Trash" />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-16 pt-10 sm:px-16">
        <div className="mx-auto max-w-[880px]">
          <div className="mb-4 flex items-end justify-between">
            <div>
              <h1 className="text-[32px] font-bold tracking-[-0.02em]">Trash</h1>
              <p className="text-[13.5px] text-ink-muted">Pages and databases you deleted, with everything inside them.</p>
            </div>
            {items.length ? (
              <Button
                type="button"
                variant="outlineDanger"
                size="xs"
                onClick={() => window.confirm("Permanently delete everything in Trash?") && void garden.emptyTrash(spaceIds)}
                className="rounded-md border-outline px-2.5 py-1 text-[13px]"
              >
                Empty trash
              </Button>
            ) : null}
          </div>
          <div className="border-t border-outline/70">
            {bySpace
              ? bySpace.map((id) => (
                  <div key={id}>
                    <div className="flex items-center gap-2 px-2 pb-1 pt-3 text-[11.5px] font-semibold text-ink-muted">
                      <span className="size-2 rounded-sm bg-ion-deep/70" aria-hidden />
                      {spaces.find((s) => s.id === id)?.name ?? id}
                    </div>
                    {items.filter((it) => it.spaceId === id).map(row)}
                  </div>
                ))
              : items.map(row)}
            {!isLoading && !items.length ? <div className="py-16 text-center text-[13.5px] text-ink-muted">Trash is empty</div> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
