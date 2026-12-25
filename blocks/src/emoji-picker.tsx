import * as React from "react";
import { Apple, Car, Dumbbell, Flag, Hash, Leaf, Lightbulb, Search, Smile, SmilePlus } from "lucide-react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import { Input } from "./input";
import { cn } from "./utils";

interface Emoji {
  unicode: string;
  label: string;
  group?: number;
  tags?: string[];
}
/** The groups of Unicode. "Component" is no group for people. */
const GROUPS: [number, string, React.ReactNode][] = [
  [0, "Smileys", <Smile />],
  [1, "People", <span className="text-base">👋</span>],
  [3, "Animals and nature", <Leaf />],
  [4, "Food", <Apple />],
  [5, "Travel", <Car />],
  [6, "Activities", <Dumbbell />],
  [7, "Things", <Lightbulb />],
  [8, "Signs", <Hash />],
  [9, "Flags", <Flag />],
];
let all: Promise<Emoji[]> | undefined;
/** About 90 KB, so it only comes when somebody looks for an emoji. */
const load = () =>
  (all ??= import("emojibase-data/en/compact.json").then(
    (m) => (m.default as Emoji[]).filter((e) => e.group !== undefined && e.group !== 2),
    (e) => ((all = undefined), Promise.reject(e)),
  ));

export interface EmojiPickerProps {
  onPick: (emoji: string) => void;
  /** Offered first, such as those used last. */
  recent?: string[];
}

const COLUMNS = 8;

/** All emoji, by group and with a search. It has the size of a popover. */
export function EmojiPicker({ onPick, recent = [] }: EmojiPickerProps) {
  const [emoji, setEmoji] = React.useState<Emoji[]>();
  const [failed, setFailed] = React.useState(false);
  const [text, setText] = React.useState("");
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    let there = true;
    load().then((e) => there && setEmoji(e), () => there && setFailed(true));
    return () => void (there = false);
  }, []);
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? emoji?.filter((e) => words.every((w) => e.label.toLowerCase().split(/[^a-z0-9]+/).some((l) => l.startsWith(w)) || e.tags?.some((t) => t.startsWith(w)))).slice(0, 160) : undefined;
  const groups: [string, Emoji[]][] = !emoji ? [] : found ? [["Found", found]] : [...(recent.length ? [["Used last", recent.map((unicode) => emoji.find((e) => e.unicode === unicode) ?? { unicode, label: unicode })] as [string, Emoji[]]] : []), ...GROUPS.map(([g, name]) => [name, emoji.filter((e) => e.group === g)] as [string, Emoji[]])];

  const step = (e: React.KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    if (!by) return;
    const buttons = [...box.current!.querySelectorAll<HTMLButtonElement>("[data-emoji]")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0 && e.key !== "ArrowDown") return;
    e.preventDefault();
    if (at >= 0 && at + by < 0) box.current!.querySelector("input")?.focus();
    else buttons[at < 0 ? 0 : Math.min(buttons.length - 1, at + by)]?.focus();
  };
  return (
    <div ref={box} data-slot="emoji-picker" onKeyDown={step} className="flex h-80 w-[19.5rem] max-w-full flex-col font-sans">
      <div className="p-2">
        <Input
          type="search"
          aria-label="Search emoji"
          placeholder="Search"
          startIcon={<Search />}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !found?.[0]) return;
            e.preventDefault();
            onPick(found[0].unicode);
          }}
        />
      </div>
      {found ? null : (
        <div className="flex shrink-0 justify-between border-b border-outline px-2 pb-1">
          {GROUPS.map(([g, name, icon]) => (
            <button key={g} type="button" aria-label={name} title={name} disabled={!emoji} onClick={() => box.current?.querySelector(`[data-group="${name}"]`)?.scrollIntoView({ block: "start" })} className="flex size-7 items-center justify-center rounded-sm text-ink-muted outline-none hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4">
              {icon}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {emoji ? null : <p className="p-2 text-[13px] text-ink-muted">{failed ? "The emoji could not be loaded." : "Loading…"}</p>}
        {found && !found.length ? <p className="p-2 text-[13px] text-ink-muted">Nothing found</p> : null}
        {groups.map(([name, list], n) => (
          <section key={name} data-group={name} aria-label={name} className={cn(!found && n > 1 && "[contain-intrinsic-size:auto_900px] [content-visibility:auto]")}>
            <h2 className="px-1 pt-2 pb-1 text-xs font-medium text-ink-muted">{name}</h2>
            <div className="grid grid-cols-8">
              {list.map((e) => (
                <button key={e.unicode} type="button" data-emoji tabIndex={-1} aria-label={e.label} title={e.label} onClick={() => onPick(e.unicode)} className="flex aspect-square items-center justify-center rounded-sm text-[22px] leading-none outline-none hover:bg-ink/10 focus-visible:bg-ink/10 focus-visible:outline-2 focus-visible:outline-ion-deep">
                  {e.unicode}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/** A few emoji in a row, and a button for all others. */
export function EmojiRow({ emoji, active, onPick, more }: { emoji: string[]; active?: string[]; onPick: (emoji: string) => void; more?: React.ReactNode }) {
  return (
    <div role="group" aria-label="Reactions" data-slot="emoji-row" className="flex items-center gap-0.5">
      {emoji.map((e) => (
        <button key={e} type="button" aria-label={`React with ${e}`} aria-pressed={!!active?.includes(e)} onClick={() => onPick(e)} className={cn("flex size-9 items-center justify-center rounded-full text-xl leading-none outline-none hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-ion-deep", active?.includes(e) && "bg-ion-deep/20")}>
          {e}
        </button>
      ))}
      {more}
    </div>
  );
}

/** The same as entries of a menu, in its first line. */
export function EmojiMenuRow({ emoji, active, onPick, onMore }: { emoji: string[]; active?: string[]; onPick: (emoji: string) => void; onMore: () => void }) {
  const look = "flex size-9 cursor-default items-center justify-center rounded-full text-xl leading-none outline-none focus:bg-ink/10 [&_svg]:size-5 [&_svg]:text-ink-muted";
  return (
    <DropdownMenuPrimitive.Group aria-label="Reactions" data-slot="emoji-menu-row" className="mb-1 flex items-center gap-0.5 border-b border-outline pb-1">
      {emoji.map((e) => (
        <DropdownMenuPrimitive.Item key={e} aria-label={active?.includes(e) ? `Take back ${e}` : `React with ${e}`} onSelect={() => onPick(e)} className={cn(look, active?.includes(e) && "bg-ion-deep/20")}>
          {e}
        </DropdownMenuPrimitive.Item>
      ))}
      <DropdownMenuPrimitive.Item aria-label="Another emoji" onSelect={onMore} className={look}>
        <SmilePlus />
      </DropdownMenuPrimitive.Item>
    </DropdownMenuPrimitive.Group>
  );
}
