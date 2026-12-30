import { ActivityList, Avatar, Button, EmptyState, Text, type ActivityGroup, type SceneChoice } from "@twodb/blocks";
import { Bot, History, Redo2, Undo2 } from "lucide-react";
import type { BoardContent, ChangeInfo } from "../api/layers.ts";
import { counted, day, groups, verb } from "../lib/changes.ts";
import { useLayers } from "../parts/context.tsx";

export interface Swap {
  busy: boolean;
  run: (what: { id: ChangeInfo["id"]; redo?: boolean }) => void;
}
const KINDS = { Created: "added", Changed: "changed", Deleted: "deleted" } as const;

/** What agents changed, by day, with undo. */
export function Changes({ changes, content, swap, onGo }: { changes: ChangeInfo[] | undefined; content: BoardContent; swap: Swap; onGo: (to: SceneChoice) => void }) {
  const { nameOf, shows } = useLayers();
  if (!changes) return <Text variant="muted">Loading…</Text>;
  if (!changes.length) return <EmptyState icon={<History />} title="No changes yet" description="What agents change is listed here for 30 days, and can be undone." />;
  const days: ActivityGroup[] = [];
  for (const g of groups(changes)) {
    const label = day(g.at, Date.now());
    if (days.at(-1)?.label !== label) days.push({ label, entries: [] });
    days.at(-1)!.entries.push({
      id: g.id,
      media: g.agent ? <Bot className="size-4" /> : <Avatar size="xs" name={nameOf(g.by)} />,
      who: g.agent || nameOf(g.by),
      did: verb(g.changes),
      note: g.label || undefined,
      forWhom: g.agent ? `for ${nameOf(g.by)}` : undefined,
      time: shows.short(g.at),
      undone: g.undone,
      details: g.changes.map((c) => {
        const diagram = content.diagrams.find((d) => d.key === c.key);
        return { id: c.id, title: c.title || c.key, kind: KINDS[c.what], note: counted(c) || undefined, onOpen: diagram ? () => onGo({ scene: diagram.id }) : undefined };
      }),
      action:
        g.can && !content.board.archived ? (
          <Button variant="outline" size="sm" disabled={swap.busy} onClick={() => swap.run({ id: g.changes[0]!.id, redo: g.can === "redo" })}>
            {g.can === "undo" ? <Undo2 /> : <Redo2 />} {g.can === "undo" ? "Undo" : "Bring back"}
          </Button>
        ) : undefined,
    });
  }
  return <ActivityList label="Changes of the last 30 days" groups={days} />;
}
