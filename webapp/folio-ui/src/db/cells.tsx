import { messageOf, useToasts } from "@twodb/app-kit";
import {
  Button, CellInput, CellPopover, Checkbox, CheckValue, FileValues, IconButton, LinkValue, PeopleValues, PickList, PropertyButton, PropertyInput, PropertyValue, ProblemValue, Row, Rows, RowValues, Stack, TagValues, Text, TextValue, type GridEditing, type GridMove,
} from "@twodb/blocks";
import { Download, Pencil, Plus, X } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";
import type { Cell, ColumnInfo, RowInfo } from "../api/folio.ts";
import { cellOf, hasChoices, hasPeople, idsIn, isMade, kindOf, likeOf, read, readLink, sameCell, show, textIn, timeText } from "../lib/cells.ts";
import { MOST_BYTES } from "../lib/uploads.ts";
import { useFolio } from "../parts/context.tsx";
import { useDb } from "./context.tsx";
import { LinkedRows } from "./relations.tsx";

/** A value to look at. `wrap`: on several lines if there is room for them. `still`: on something that is pressed as a whole, so links are only text. */
export function CellValue({ column, cell, wrap, still }: { column: ColumnInfo; cell: Cell | undefined; wrap?: boolean; still?: boolean }) {
  const { names } = useDb();
  const { addressOf, openPage } = useFolio();
  const kind = likeOf(column);
  if (cell && "Problem" in cell) return <ProblemValue wrap={wrap}>{cell.Problem}</ProblemValue>;
  if (kind === "Checkbox") return <CheckValue checked={!!cell && "Yes" in cell && cell.Yes} />;
  if (!cell) return null;
  if (hasChoices(kind)) return <TagValues wrap={wrap} tags={column.choices.filter((c) => idsIn(cell).includes(c.id))} />;
  if (hasPeople(kind)) return <PeopleValues wrap={wrap} names={idsIn(cell).map(names.person)} />;
  if (kind === "Files") return <FileValues wrap={wrap} names={idsIn(cell).map(names.file)} />;
  if (kind === "Relation") return <RowValues wrap={wrap} rows={idsIn(cell).map((id) => ({ id, title: names.row(id), href: still ? undefined : addressOf(id) }))} onOpen={openPage} />;
  if (kind === "Link" && !still) {
    const address = readLink(textIn(cell));
    if (address) return <LinkValue address={address} />;
  }
  if (wrap && "Text" in cell && kind === "Text") return <Text as="span" wrap="anywhere">{cell.Text}</Text>;
  return <TextValue tone={kind === "Number" ? "number" : "normal"}>{show(column, cell, names)}</TextValue>;
}
type InputType = "text" | "lines" | "number" | "date" | "datetime-local" | "url";
const INPUTS: Record<string, InputType> = { Title: "text", Text: "lines", Number: "number", Day: "date", Time: "datetime-local", Link: "url" };
/** What is in the field while a value is written. */
const fieldText = (cell: Cell | undefined) => (!cell ? "" : "Number" in cell ? String(cell.Number) : "Time" in cell ? timeText(cell.Time) : textIn(cell));

/** Reads what was written and saves it. `writing`: not yet, so what the others save is still what the user sees. */
function useWritten(row: RowInfo, column: ColumnInfo, writing: boolean) {
  const { names, saveCell } = useDb();
  // If somebody else changes the cell while the user writes, that must not be taken for what the user saw. Then both are asked about.
  const start = useRef(row.cells[column.id]);
  if (!writing) start.current = row.cells[column.id];
  // A value that was not touched stays exactly as it is: a field has no seconds.
  const isOld = (text: string) => text === fieldText(start.current);
  return {
    problem: (text: string) => (isOld(text) ? undefined : ((r) => ("problem" in r ? r.problem : undefined))(read(column, text, names))),
    save: (text: string) => {
      const r = read(column, text, names);
      if (!isOld(text) && "problem" in r === false) void saveCell(row, column, r.cell, { cell: start.current });
    },
  };
}
/** Choosing choices or people. Each press is saved. */
export function Choosing({ row, column, typed, onDone }: { row: RowInfo; column: ColumnInfo; typed?: string; onDone?: (then?: GridMove) => void }) {
  const { names, saveCell, makeChoices, ask } = useDb();
  const kind = kindOf(column.settings);
  const chosen = idsIn(row.cells[column.id]);
  const now = useRef(row);
  now.current = row;
  const isChoice = hasChoices(kind);
  return (
    <PickList
      label={column.name}
      options={isChoice ? column.choices : names.people}
      chosen={chosen}
      many={kind !== "Choice"}
      typed={typed}
      onChange={(ids) => void saveCell(row, column, cellOf(kind, ids))}
      onCreate={isChoice ? (name) => void makeChoices(column, [name]).then((ids) => ids && saveCell(now.current, column, cellOf(kind, kind === "Choice" ? ids : [...idsIn(now.current.cells[column.id]), ...ids]))) : undefined}
      onDone={onDone}
      footer={
        isChoice ? (
          <Button variant="quiet" size="compact" width="full" align="start" onClick={() => (onDone?.(), ask({ is: "change", column }))}>
            <Pencil /> Edit the choices
          </Button>
        ) : undefined
      }
    />
  );
}
/** The files of a cell: adding, saving, taking out. */
export function FilesOf({ row, column }: { row: RowInfo; column: ColumnInfo }) {
  const { host, uploads } = useFolio();
  const { info, table, names, saveCell, tried } = useDb();
  const { toast } = useToasts();
  const field = useRef<HTMLInputElement>(null);
  const now = useRef(row);
  now.current = row;
  const sending = useSyncExternalStore(uploads.subscribe, uploads.get);
  const ids = idsIn(row.cells[column.id]);
  const add = async (files: File[]) => {
    const made: string[] = [];
    for (const f of files) {
      if (!f.size) toast(`“${f.name}” is empty, or a folder.`, { tone: "error" });
      else if (f.size > MOST_BYTES) toast(`“${f.name}” is too large.`, { tone: "error" });
      else
        try {
          const id = await uploads.add(info.page.id, f, [column.id, row.id]);
          table.titles = { ...table.titles, [id]: f.name || "file" };
          made.push(id);
        } catch (e) {
          toast(`“${f.name}”: ${messageOf(e)}`, { tone: "error" });
        }
    }
    if (made.length) await saveCell(now.current, column, { Many: [...idsIn(now.current.cells[column.id]), ...made] });
  };
  return (
    <Stack gap="sm">
      {ids.length ? (
        <Rows>
          {ids.map((id) => {
            const u = sending.get(id);
            const name = names.file(id);
            return (
              <Row
                key={id}
                title={name}
                description={u ? (u.error ?? `${Math.round(u.progress * 100)}% sent`) : undefined}
                actions={
                  <>
                    {u?.error ? <Button size="xs" variant="secondary" onClick={() => uploads.again(id)}>Try again</Button> : null}
                    {u ? null : <IconButton label={`Save ${name}`} onClick={() => void tried(async () => host.openFile(await host.call("folio.file.link", { id })))}><Download /></IconButton>}
                    <IconButton label={`Take out ${name}`} onClick={() => void saveCell(row, column, ids.length > 1 ? { Many: ids.filter((i) => i !== id) } : undefined)}><X /></IconButton>
                  </>
                }
              />
            );
          })}
        </Rows>
      ) : (
        <Text variant="muted">No file yet.</Text>
      )}
      <Button variant="secondary" size="compact" onClick={() => field.current?.click()}>
        <Plus /> Add files
      </Button>
      <input ref={field} type="file" multiple hidden aria-label={`Files for ${column.name}`} onChange={(e) => (void add([...(e.target.files ?? [])]), (e.target.value = ""))} />
    </Stack>
  );
}

/** The editor of a cell in a table. */
export function CellEditor({ row, column, editing }: { row: RowInfo; column: ColumnInfo; editing: GridEditing }) {
  const kind = kindOf(column.settings);
  const { problem, save } = useWritten(row, column, true);
  const input = INPUTS[kind];
  if (input)
    return (
      <CellInput
        label={column.name}
        type={input}
        align={kind === "Number" ? "end" : "start"}
        value={fieldText(row.cells[column.id])}
        replace={editing.replace}
        problem={problem}
        onDone={(text, then) => {
          if (text !== undefined) save(text);
          editing.done(then);
        }}
      />
    );
  return (
    <CellPopover label={column.name} value={<CellValue still column={column} cell={row.cells[column.id]} />} onClose={() => editing.done()}>
      {kind === "Files" ? <FilesOf row={row} column={column} /> : kind === "Relation" ? <LinkedRows row={row} column={column} typed={editing.typed} onDone={editing.done} /> : <Choosing row={row} column={column} typed={editing.typed} onDone={editing.done} />}
    </CellPopover>
  );
}
/** A value of a row on its page, to be changed there. */
export function PropertyField({ row, column, onDirty }: { row: RowInfo; column: ColumnInfo; onDirty?: (dirty: boolean) => void }) {
  const kind = kindOf(column.settings);
  const { saveCell } = useDb();
  const [writing, setWriting] = useState(false);
  const { problem, save } = useWritten(row, column, writing);
  const cell = row.cells[column.id];
  const value = cell && !sameCell(cell, undefined) ? <CellValue column={column} cell={cell} wrap /> : undefined;
  if (isMade(kind)) return <PropertyValue>{likeOf(column) === "Checkbox" && !(cell && "Problem" in cell) ? <CellValue column={column} cell={cell} /> : value}</PropertyValue>;
  if (kind === "Checkbox")
    return (
      <PropertyValue>
        <Checkbox aria-label={column.name} checked={!!cell} onCheckedChange={(on) => void saveCell(row, column, on === true ? { Yes: true } : undefined)} />
      </PropertyValue>
    );
  const input = INPUTS[kind];
  if (input) return <PropertyInput label={column.name} type={input} value={fieldText(cell)} problem={problem} onSave={save} onDirty={(on) => (setWriting(on), onDirty?.(on))} />;
  return (
    <PropertyButton label={column.name} beside={kind === "Relation" ? value : undefined} content={(close) => (kind === "Files" ? <FilesOf row={row} column={column} /> : kind === "Relation" ? <LinkedRows row={row} column={column} onDone={close} /> : <Choosing row={row} column={column} onDone={close} />)}>
      {value}
    </PropertyButton>
  );
}
