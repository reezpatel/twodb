import { useSyncExternalStore } from "react";
import { Badge, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, Text, type BadgeProps } from "../../src";
import { sessions } from "./mock";
import type { Session, Tag } from "./types";

/** In the order of the menu. `rank`: the place in the list. One without a tag comes before all of them, as nobody has looked after it yet. */
const tags: Record<Tag, { short: string; name: string; tone: BadgeProps["tone"]; rank: number }> = {
  progress: { short: "IP", name: "In progress", tone: "info", rank: 2 },
  review: { short: "RE", name: "Review", tone: "neutral", rank: 3 },
  hold: { short: "HO", name: "Hold", tone: "neutral", rank: 4 },
  done: { short: "DO", name: "Done", tone: "success", rank: 5 },
  attention: { short: "AT", name: "Attention", tone: "warning", rank: 1 },
};
const all = Object.entries(tags) as [Tag, (typeof tags)[Tag]][];

// They can really be changed here, unlike the rest of the mock, to see how the list sorts itself.
let now: Readonly<Record<string, Tag | undefined>> = Object.fromEntries(sessions.map((s) => [s.id, s.tag]));
const listeners = new Set<() => void>();
const watch = (tell: () => void) => (listeners.add(tell), () => void listeners.delete(tell));
export const useTags = () => useSyncExternalStore(watch, () => now);
function setTag(id: string, tag: Tag | undefined) {
  now = { ...now, [id]: tag };
  listeners.forEach((tell) => tell());
}

export function TagBadge({ tag }: { tag: Tag }) {
  const { short, name, tone } = tags[tag];
  return <Badge size="xs" tone={tone} role="img" aria-label={`Tag: ${name}`} title={name}>{short}</Badge>;
}
/** For the menu of a session. */
export function TagItems({ of: s }: { of: Session }) {
  const tag = useTags()[s.id];
  return (
    <DropdownMenuRadioGroup value={tag ?? "none"} onValueChange={(v) => setTag(s.id, v === "none" ? undefined : (v as Tag))}>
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
/** By tag, and with the same tag the one used last first. */
export const byTag = (of: ReturnType<typeof useTags>) => (a: Session, b: Session) => rank(of[a.id]) - rank(of[b.id]) || b.used - a.used;
const rank = (t: Tag | undefined) => (t ? tags[t].rank : 0);
