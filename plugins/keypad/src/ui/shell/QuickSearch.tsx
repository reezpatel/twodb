import { useEffect, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { CornerDownLeft, Plus, Search } from "lucide-react";
import { Badge, Button, Dialog, DialogContent, DialogTitle, Input, MenuLabel, cn } from "@twodb/blocks";
import { useGarden } from "../lib/queries.js";
import { useApi, useKeypad, useNavigate } from "../lib/keypad-context.js";
import { RecordIcon } from "../ui/RecordIcon.js";

/** ⌘K: full-text search across notes + databases, or create a page from the query. */
export function QuickSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const api = useApi();
  const garden = useGarden();
  const { spaces, activeSpaceId, spaceName } = useKeypad();
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 150);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (!open) setQ("");
  }, [open]);
  const { data } = useQuery({
    queryKey: ["quick-search", debounced],
    queryFn: () => api.search(debounced, { limit: 20 }),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const hits = data?.hits ?? [];
  const items = [...hits.map((h) => ({ kind: "hit" as const, h })), ...(q.trim() ? [{ kind: "create" as const }] : [])];
  useEffect(() => setActive(0), [debounced]);

  const choose = async (i: number) => {
    const it = items[i];
    if (!it) return;
    onOpenChange(false);
    if (it.kind === "hit") navigate(`/${it.h.id}`);
    else {
      // a page created from the search box lands in the Space on screen
      const p = await garden.createPage({ title: q.trim(), spaceId: activeSpaceId });
      navigate(`/${p.id}`);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[18%] w-[min(640px,94vw)] max-w-none translate-y-0 gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex items-center gap-2 border-b border-outline px-4">
          <Search size={16} className="text-ink-muted" />
          <Input
            size="lg"
            appearance="bare"
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), setActive((a) => Math.min(a + 1, items.length - 1)));
              if (e.key === "ArrowUp") (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
              if (e.key === "Enter") (e.preventDefault(), void choose(active));
            }}
            placeholder="Search docs or type to create…"
            className="h-12 flex-1 rounded-none px-0 text-[15px]"
          />
        </div>
        <div className="max-h-[420px] overflow-y-auto p-1.5">
          {!q && hits.length ? <MenuLabel>Recent</MenuLabel> : null}
          {items.map((it, i) =>
            it.kind === "hit" ? (
              <Button
                key={it.h.id}
                type="button"
                variant="ghost"
                size="xs"
                width="full"
                align="start"
                onMouseEnter={() => setActive(i)}
                onClick={() => void choose(i)}
                className={cn("h-auto items-start gap-2.5 rounded-md px-2.5 py-2 text-left font-normal hover:bg-transparent", i === active && "bg-ink/[0.06]")}
              >
                <RecordIcon icon={it.h.icon} kind={it.h.kind} size={16} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[14px] font-medium">{it.h.title || "Untitled"}</span>
                    {it.h.parentTitle ? <span className="truncate text-[12px] text-ink-muted">in {it.h.parentTitle}</span> : null}
                    {spaces.length > 1 && it.h.spaceId ? (
                      <Badge className="rounded border-transparent bg-ink/[0.06] px-1 text-[11px] font-normal">{spaceName(it.h.spaceId)}</Badge>
                    ) : null}
                  </span>
                  {it.h.snippet ? <span className="block truncate text-[12.5px] text-ink-muted">{it.h.snippet}</span> : null}
                </span>
                {i === active ? <CornerDownLeft size={13} className="mt-1 text-ink-muted" /> : null}
              </Button>
            ) : (
              <Button
                key="create"
                type="button"
                variant="ghost"
                size="xs"
                width="full"
                align="start"
                onMouseEnter={() => setActive(i)}
                onClick={() => void choose(i)}
                className={cn("gap-2.5 rounded-md px-2.5 py-2 text-left text-[14px] font-normal hover:bg-transparent", i === active && "bg-ink/[0.06]")}
              >
                <Plus size={16} className="text-ink-muted" /> New page “{q.trim()}”
                {spaces.length > 1 ? <span className="text-[12px] text-ink-muted">in {spaceName(activeSpaceId)}</span> : null}
              </Button>
            ),
          )}
          {q && !hits.length ? <div className="px-3 py-2 text-[13px] text-ink-muted">No matches</div> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
