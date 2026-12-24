import { codeOf, messageOf, newId } from "@twodb/app-kit";
import { Button, ChipsInput, Select, Stack, Text, type UnderstoodChip } from "@twodb/blocks";
import { CalendarDays, Clock, Folder, Plus, Repeat, Tag, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TicketInfo } from "../api/tacktick.ts";
import { movePlain, readLine, wordsOf, type Chip, type ChipKind, type Line } from "../lib/quick.ts";
import { showRepeat } from "../lib/repeat.ts";
import { setUnsaved } from "../lib/unsaved.ts";
import { PRIORITY_NAMES } from "../lib/words.ts";
import { useTacktick } from "./context.tsx";
import { useAction } from "./data.ts";
import { priorityIcon } from "./show.tsx";

const KINDS: Record<ChipKind, string> = { day: "Due", time: "Time", priority: "Priority", label: "Label", assignee: "Assignee", board: "Board", repeat: "Repeats" };

/**
 * One line for a new ticket. `usual` is added if the line says nothing about it, such as `today` in the list of today, so
 * the new ticket is where it was typed.
 */
export function QuickAdd({ board, usual, autoFocus, large, onDone, onEscape }: { board?: string; usual?: { kind: ChipKind; text: string }; autoFocus?: boolean; large?: boolean; onDone?: (t: TicketInfo) => void; onEscape?: () => void }) {
  const { host, boards, start, today, me, people, day } = useTacktick();
  const [text, setText] = useState("");
  const [plain, setPlain] = useState<number[]>([]);
  const [without, setWithout] = useState(false);
  const usualBoard = board ?? boards.find((b) => b.board.id === start.preference?.default_board)?.board.id ?? boards[0]?.board.id;
  const [chosen, setChosen] = useState<string>();
  const target = chosen && boards.some((b) => b.board.id === chosen) ? chosen : usualBoard;
  // The same one again creates nothing, so a second try is safe.
  const id = useRef(newId<"TicketRow">());

  const typed = readLine(text, today, plain);
  const has = usual && typed.chips.some((c) => c.kind === usual.kind || (usual.kind === "day" && ["time", "repeat"].includes(c.kind)));
  const whole = usual && text.trim() && !has && !without ? `${text} ${usual.text}` : text;
  const line = whole === text ? typed : readLine(whole, today, plain);
  const own = wordsOf(text).length;

  const key = useRef(`quick ${id.current}`).current;
  useEffect(() => {
    setUnsaved(key, !!text.trim());
    return () => setUnsaved(key, false);
  }, [key, text]);

  const add = useAction(
    () => host.call("tacktick.ticket.quick", { id: id.current, text: whole, today, board: target ?? null, plain }),
    ["tickets", "ticket"],
    (t) => {
      setText("");
      setPlain([]);
      setWithout(false);
      id.current = newId();
      onDone?.(t);
    },
  );
  const submit = () => {
    if (!add.isPending && line.title) add.mutate();
  };
  const chips = line.chips.map((c): UnderstoodChip => ({ id: `${c.kind} ${c.from}`, kind: KINDS[c.kind], ...look(c, line) }));
  function look(c: Chip, l: Line): { icon: ReactNode; label: string } {
    const word = wordsOf(whole).slice(c.from, c.to).join(" ").replace(/^[#@/]|[,.;:?!)]+$/g, "");
    switch (c.kind) {
      case "day":
        return { icon: <CalendarDays />, label: day(l.day!) };
      case "time":
        return { icon: <Clock />, label: l.time! };
      case "priority":
        return { icon: priorityIcon(l.priority!), label: PRIORITY_NAMES[l.priority!]! };
      case "label":
        return { icon: <Tag />, label: word };
      case "assignee": {
        const name = word.toLowerCase();
        const fit = name === "me" ? [me] : people.filter((p) => p.name.toLowerCase().split(/\s+/).includes(name));
        return { icon: <UserRound />, label: fit.length === 1 ? fit[0]!.name : word };
      }
      case "board":
        return { icon: <Folder />, label: boards.find((b) => b.board.prefix === word.toUpperCase())?.board.name ?? word };
      case "repeat":
        return { icon: <Repeat />, label: showRepeat(l.repeats!) };
    }
  }
  const press = (at: string) => {
    const c = line.chips.find((c) => `${c.kind} ${c.from}` === at);
    if (!c) return;
    // The word that was only added.
    if (c.from >= own) return setWithout(true);
    setPlain([...plain, ...Array.from({ length: c.to - c.from }, (_, i) => c.from + i)]);
  };
  return (
    <Stack gap="xs">
      <ChipsInput
        label="New ticket"
        placeholder="Pay rent tomorrow 5pm !high #home every month"
        autoFocus={autoFocus}
        size={large ? "lg" : "md"}
        startIcon={<Plus />}
        value={text}
        onChange={(next) => {
          setPlain(movePlain(text, next, plain));
          setText(next);
          if (add.error) add.reset();
        }}
        chips={chips}
        onChip={press}
        onSubmit={submit}
        onEscape={onEscape}
        end={
          text.trim() && !board && !line.board && boards.length > 1 ? (
            <Select aria-label="On which board" size="sm" span="sm" value={target} onValueChange={setChosen} options={boards.map((b) => ({ value: b.board.id, label: b.board.name }))} />
          ) : undefined
        }
        action={
          <Button size={large ? "lg" : "md"} onClick={submit} disabled={!line.title || add.isPending}>
            Add
          </Button>
        }
      />
      {add.error ? (
        <Text variant="danger" as="div" role="alert">
          {codeOf(add.error) === "offline" ? "The server cannot be reached. Try again; nothing is added twice." : messageOf(add.error)}
        </Text>
      ) : text.trim() && !line.title ? (
        <Text variant="hint">It needs a title. Press a chip to make it text again.</Text>
      ) : null}
    </Stack>
  );
}
