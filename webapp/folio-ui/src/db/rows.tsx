import { messageOf, newId, useToasts } from "@twodb/app-kit";
import {
  Button, Dialog, DialogContent, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, Field, FormDialog, IconButton, Input, Row, Rows, Select, Stack, Text, Toolbar, Spacer, TwoValues,
} from "@twodb/blocks";
import { ArrowDown, ArrowUp, CalendarDays, Copy, ExternalLink, FolderInput, LayoutTemplate, Link, Maximize2, MoreHorizontal, PanelRight, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Cell, NewRow, RowInfo } from "../api/folio.ts";
import { isDay, isMade, kindOf, sameCell, textIn } from "../lib/cells.ts";
import { between, compare, spread } from "../lib/order.ts";
import { AT_ONCE, type Change } from "../lib/table.ts";
import { put } from "../lib/tree.ts";
import { count } from "../lib/words.ts";
import { useFolio } from "../parts/context.tsx";
import { CellValue } from "./cells.tsx";
import { useDb } from "./context.tsx";
import type { ShownList } from "./lists.ts";
import { DraftValue } from "./panels.tsx";

/** What is done with rows from any view. */
export function useRowActions() {
  const { host } = useFolio();
  const db = useDb();
  const { table, id, tried, again, isHome } = db;
  const { toast } = useToasts();
  return useMemo(() => {
    const parts = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / AT_ONCE) }, (_, i) => ids.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
    const draft = (row: Partial<NewRow> & { id: string; place: string }): NewRow => ({ cells: {}, from: null, template: false, ...row });
    return {
      /** A new row, shown at once. `at`: where in the list. */
      add(list: ShownList | undefined, cells: Record<string, Cell>, at: "top" | "end" = "top", from?: string): { id: string; saved: Promise<boolean> } {
        const row = newId<"Page">();
        const rows = list?.rows ?? [];
        const own = !list?.list.o.asked.sort.length;
        // Without its own order, it goes behind all others.
        const place = !own || (at === "end" && !list?.more) ? between(rows.reduce<string | undefined>((a, r) => (a === undefined || compare(r.place, a) > 0 ? r.place : a), undefined)) : between(undefined, rows[0]?.place);
        list?.list.insert({ id: row, place, cells, icon: "", text: false, picture: null }, at === "end" ? rows.at(-1)?.id : undefined);
        return { id: row, saved: table.add([draft({ id: row, place, cells, from: from ?? null })]) };
      },
      /** Several at the end, in this order, together with changes of others. */
      addAll(list: ShownList | undefined, all: Record<string, Cell>[], changes: Change[]): Promise<boolean> {
        const last = (list?.rows ?? []).reduce<string | undefined>((a, r) => (a === undefined || compare(r.place, a) > 0 ? r.place : a), undefined);
        const places = spread(last, undefined, all.length);
        const made = all.map((cells, i) => draft({ id: newId<"Page">(), place: places[i]!, cells }));
        made.reduce((after, r) => (list?.list.insert({ id: r.id, place: r.place, cells: r.cells, icon: "", text: false, picture: null }, after), r.id as string), list?.rows.at(-1)?.id as string | undefined as string);
        return table.add(made, changes);
      },
      /** Puts it before another row, or at the end. */
      move(list: ShownList, row: RowInfo, before: string | undefined, changes: Change[] = [], after?: string) {
        const own = !list.list.o.asked.sort.length;
        const rows = list.rows.filter((r) => r.id !== row.id);
        let i = before === undefined ? rows.length : rows.findIndex((r) => r.id === before);
        if (i < 0) i = rows.length;
        // Behind the last one there are others that are not here, so it goes just before that one.
        if (i === rows.length && list.more && i) i--;
        const near = rows.slice(Math.max(0, i - 50), i + 50);
        const places = own ? put(near, row.id, rows[i]?.id) : new Map<string, string>();
        // The place of the row itself may be the right one already.
        if (own && !places.has(row.id)) places.set(row.id, row.place);
        list.list.put({ ...row, place: places.get(row.id) ?? row.place }, after ?? rows[i - 1]?.id);
        return table.save(changes, places).then((ok) => (list.list.hold(undefined), ok));
      },
      copy: (row: RowInfo) => table.add([draft({ id: newId<"Page">(), place: row.place + "V", cells: {}, from: row.id })]).then((ok) => ok && toast("The row was copied.")),
      async template(from?: RowInfo) {
        const made = newId<"Page">();
        const ok = await table.add([draft({ id: made, place: "a0", template: true, from: from?.id ?? null })]);
        await again();
        return ok ? made : undefined;
      },
      async trash(ids: string[]) {
        const done = await tried(async () => {
          for (const some of parts(ids)) await host.call("folio.row.trash", { database: id, ids: some });
          return true;
        });
        if (!done) return false;
        table.remove(ids);
        table.news();
        const what = isHome ? count(ids.length, "page") : count(ids.length, "row");
        toast(`${what} ${ids.length === 1 ? "is" : "are"} in the trash.`, {
          action: {
            label: "Undo",
            run: () =>
              void tried(async () => {
                for (const some of parts(ids)) await host.call("folio.row.restore", { database: id, ids: some });
                table.news();
              }),
          },
        });
        void again();
        return true;
      },
    };
  }, [host, table, id, tried, again, isHome, toast]);
}

export interface RowMenuProps {
  row: RowInfo;
  onOpen?: () => void;
  /** Where it can go instead of dragging it. */
  moves?: { name: string; label: string; options: { id: string; name: string; now?: boolean }[]; onPick: (id: string) => void };
  onStep?: (by: -1 | 1) => void;
  onDay?: () => void;
  size?: "sm" | "md";
}
/** All that can be done with one row. */
export function RowMenu({ row, onOpen, moves, onStep, onDay, size = "sm" }: RowMenuProps) {
  const { nameOf, info } = useDb();
  const { openPage, addressOf } = useFolio();
  const { toast } = useToasts();
  const act = useRowActions();
  // There are many rows, so a menu is only made when it is wanted.
  const [open, setOpen] = useState<boolean>();
  const button = (
    <IconButton label={`Options of ${nameOf(row)}`} size={size} active={!!open} tabIndex={-1} onClick={open === undefined ? () => setOpen(true) : undefined}>
      <MoreHorizontal />
    </IconButton>
  );
  if (open === undefined) return button;
  const isTemplate = info.templates.some((t) => t.id === row.id);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8}>
        {onOpen ? <DropdownMenuItem onSelect={onOpen}><PanelRight /> Open</DropdownMenuItem> : null}
        <DropdownMenuItem onSelect={() => openPage(row.id)}><Maximize2 /> Open as a page</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openPage(row.id, true)}><ExternalLink /> Open in a new tab</DropdownMenuItem>
        <DropdownMenuSeparator />
        {moves ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger><FolderInput /> {moves.label}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {moves.options.map((o) => <DropdownMenuItem key={o.id} disabled={o.now} onSelect={() => moves.onPick(o.id)}>{o.name}</DropdownMenuItem>)}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        {onDay ? <DropdownMenuItem onSelect={onDay}><CalendarDays /> Move to another day</DropdownMenuItem> : null}
        {onStep ? (
          <>
            <DropdownMenuItem onSelect={() => onStep(-1)}><ArrowUp /> Move up</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onStep(1)}><ArrowDown /> Move down</DropdownMenuItem>
          </>
        ) : null}
        <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(addressOf(row.id)).then(() => toast("The link was copied."), () => toast("The browser does not allow copying.", { tone: "error" }))}><Link /> Copy link</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void act.copy(row)}><Copy /> Make a copy</DropdownMenuItem>
        {isTemplate ? null : <DropdownMenuItem onSelect={() => void act.template(row).then((id) => id && toast("“New” offers it as a template now."))}><LayoutTemplate /> Make a template from it</DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => void act.trash([row.id])}><Trash2 /> Move to trash</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What can be done with several rows at once. */
export function SelectedRows({ rows, more, onClear }: { rows: readonly RowInfo[]; /** Not all rows of the database are here. */ more: boolean; onClear: () => void }) {
  const act = useRowActions();
  const [setting, setSetting] = useState(false);
  return (
    <Toolbar label="Selected rows" wrap>
      <Text as="span" weight="medium">{count(rows.length, "row")} selected</Text>
      {more ? <Text as="span" variant="hint">of those that are loaded</Text> : null}
      <Spacer />
      <Button size="compact" variant="secondary" onClick={() => setSetting(true)}>Set a property</Button>
      <Button size="compact" variant="outlineDanger" onClick={() => void act.trash(rows.map((r) => r.id)).then((ok) => ok && onClear())}><Trash2 /> Move to trash</Button>
      <IconButton label="Select none" onClick={onClear}><X /></IconButton>
      {setting ? <SetMany rows={rows} onClose={() => setSetting(false)} /> : null}
    </Toolbar>
  );
}
function SetMany({ rows, onClose }: { rows: readonly RowInfo[]; onClose: () => void }) {
  const { columns, saveMany } = useDb();
  const all = columns.filter((c) => !isMade(kindOf(c.settings)) && !["Title", "Files"].includes(kindOf(c.settings)));
  const [column, setColumn] = useState(all[0]?.id);
  const [how, setHow] = useState("set");
  const [value, setValue] = useState<Cell>();
  const c = all.find((x) => x.id === column);
  const kind = c && kindOf(c.settings);
  const to = kind === "Checkbox" && !value ? undefined : value;
  const save = () => {
    if (!c) return;
    onClose();
    void saveMany(rows.map((r) => ({ row: r.id, column: c.id, from: r.cells[c.id], to: how === "empty" ? undefined : to })), `“${c.name}” was set in ${count(rows.length, "row")}.`);
  };
  return (
    <FormDialog open onOpenChange={onClose} title={`Set a property of ${count(rows.length, "row")}`} submitLabel="Set" submitDisabled={!c || (how === "set" && !value && kind !== "Checkbox")} onSubmit={save}>
      {c ? (
        <>
          <Field label="Property"><Select value={column} onValueChange={(v) => (setColumn(v), setValue(undefined))} options={all.map((x) => ({ value: x.id, label: x.name }))} /></Field>
          <Field label="What"><Select value={how} onValueChange={setHow} options={[{ value: "set", label: "A new value" }, { value: "empty", label: "Make it empty" }]} /></Field>
          {how === "set" ? <DraftValue key={c.id} column={c} value={value} onChange={setValue} /> : null}
        </>
      ) : <Text variant="muted">There is no property that can be set.</Text>}
    </FormDialog>
  );
}

/** Values that two people have changed at the same time. */
export function Conflicts({ rows, only }: { rows: readonly RowInfo[]; /** Only those of this row. */ only?: string }) {
  const { table, columns, nameOf } = useDb();
  const { conflicts } = useSyncExternalStore(table.subscribe, table.get);
  const all = only ? conflicts.filter((c) => c.row === only) : conflicts;
  const c = all[0];
  const column = columns.find((x) => x.id === c?.column);
  // A property that is gone has no value to choose.
  useEffect(() => { if (c && !column) table.answer(c, "theirs"); }, [c, column, table]);
  if (!c || !column) return null;
  const row = rows.find((r) => r.id === c.row);
  const value = (cell?: Cell) => (sameCell(cell, undefined) && kindOf(column.settings) !== "Checkbox" ? <Text as="span" variant="muted">Empty</Text> : <CellValue column={column} cell={cell} />);
  return <TwoValues key={`${c.row} ${c.column}`} of={[row && !only ? nameOf(row) : "", column.name].filter(Boolean).join(": ") + (all.length > 1 ? ` (1 of ${all.length})` : "")} mine={value(c.mine)} theirs={value(c.theirs)} onKeep={(which) => table.answer(c, which)} />;
}

export function DayAsk({ title, day, onPick, onClose }: { title: string; day?: string; onPick: (day: string) => void; onClose: () => void }) {
  const [text, setText] = useState(day ?? "");
  return (
    <FormDialog open onOpenChange={onClose} title={title} submitLabel="Move" submitDisabled={!isDay(text)} onSubmit={() => (onPick(text), onClose())}>
      <Field label="Day"><Input type="date" value={text} autoFocus onChange={(e) => setText(e.target.value)} /></Field>
    </FormDialog>
  );
}

/** Deleted rows of the database, for 30 days. */
export function DeletedRows({ onClose }: { onClose: () => void }) {
  const { host } = useFolio();
  const { table, nameOf, id, tried, again, columns } = useDb();
  const [list] = useState(() => table.list({ sort: [], trashed: true }));
  useEffect(() => (list.loadMore(), () => table.forget(list)), [list, table]);
  const { rows, more, fresh, error } = useSyncExternalStore(list.subscribe, list.get);
  const [sure, setSure] = useState<string>();
  const run = (row: RowInfo, call: () => Promise<unknown>) =>
    void tried(async () => {
      await call();
      list.remove(new Set([row.id]));
      setSure((now) => (now === row.id ? undefined : now));
      await again();
    });
  const about = (row: RowInfo) => columns.slice(1).map((c) => textIn(row.cells[c.id])).find((t) => t && !/^[0-9A-Z]{26}$/.test(t))?.slice(0, 100);
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body" size="lg">
        <DialogHeader><DialogTitle>Deleted rows</DialogTitle></DialogHeader>
        <Text variant="hint">They stay here for 30 days.</Text>
        {error ? <Text variant="danger">{messageOf(error)}</Text> : fresh ? <Text variant="muted">Loading…</Text> : rows.length ? (
          <Rows>
            {rows.map((r) => (
              <Row
                key={r.id} title={nameOf(r)} description={about(r)}
                actions={
                  <>
                    <Button size="compact" variant="secondary" aria-label={`Restore ${nameOf(r)}`} onClick={() => run(r, () => host.call("folio.row.restore", { database: id, ids: [r.id] }))}>Restore</Button>
                    <Button size="compact" variant={sure === r.id ? "danger" : "outlineDanger"} aria-label={sure === r.id ? `Really delete ${nameOf(r)}` : `Delete ${nameOf(r)} for good`} onClick={() => (sure === r.id ? run(r, () => host.call("folio.page.delete", { id: r.id })) : setSure(r.id))}>{sure === r.id ? "Really delete" : "Delete"}</Button>
                  </>
                }
              />
            ))}
          </Rows>
        ) : <Text variant="muted">No row is in the trash.</Text>}
        {more && !fresh ? <Stack align="center"><Button size="compact" variant="quiet" onClick={list.loadMore}>More</Button></Stack> : null}
      </DialogContent>
    </Dialog>
  );
}
