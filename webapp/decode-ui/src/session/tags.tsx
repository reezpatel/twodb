import type { SessionInfo, Tag } from "@twodb/agent-chat/api";
import { Badge, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, Text, type BadgeProps } from "@twodb/blocks";
import type { Worker } from "../lib/worker.ts";
import { useDo } from "../parts/context.tsx";

/** In the order of the menu. That of the list is in `lib/order.ts`. */
const TAGS: Record<Tag, { short: string; name: string; tone: BadgeProps["tone"] }> = {
  progress: { short: "IP", name: "In progress", tone: "info" },
  review: { short: "RE", name: "Review", tone: "neutral" },
  hold: { short: "HO", name: "Hold", tone: "neutral" },
  done: { short: "DO", name: "Done", tone: "success" },
  attention: { short: "AT", name: "Attention", tone: "warning" },
};
const all = Object.entries(TAGS) as [Tag, (typeof TAGS)[Tag]][];

export function TagBadge({ tag }: { tag: Tag }) {
  const { short, name, tone } = TAGS[tag];
  return <Badge size="xs" tone={tone} role="img" aria-label={`Tag: ${name}`} title={name}>{short}</Badge>;
}
/** For the menu of a session. */
export function TagItems({ worker, of: s }: { worker: Worker; of: SessionInfo }) {
  const doIt = useDo();
  // An older worker does not tell it, and cannot keep one.
  if (s.tag === undefined) return <DropdownMenuLabel>{`Tags need a newer worker on ${worker.place.name}`}</DropdownMenuLabel>;
  return (
    <DropdownMenuRadioGroup value={s.tag ?? "none"} onValueChange={(v) => doIt(worker.call("worker.session.set_tag", { session: s.id, tag: v === "none" ? null : (v as Tag) }))}>
      <DropdownMenuLabel>Tag</DropdownMenuLabel>
      {all.map(([id, { short, name }]) => (
        <DropdownMenuRadioItem key={id} value={id}>
          {name} <Text as="span" variant="caption">{short}</Text>
        </DropdownMenuRadioItem>
      ))}
      <DropdownMenuRadioItem value="none">None</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );
}
