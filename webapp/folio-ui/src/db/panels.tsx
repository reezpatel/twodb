import {
  Button, ButtonGroup, CheckRow, CheckRows, FilterEditor, IconButton, Input, MultiSelect, Popover, PopoverContent, PopoverTrigger, Select, Stack, Text, type FilterCondition, type FilterGroup, type FilterField,
} from "@twodb/blocks";
import { ArrowDown, ArrowUp, ListFilter, Plus, Rows3, SlidersHorizontal, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { Cell, ColumnInfo, Filter, FilterValue, ViewInfo } from "../api/folio.ts";
import { canGroup, canSort, cellOf, hasChoices, hasPeople, idsIn, isDay, isDays, likeOf, readLink, readNumber, readTime, relationOf, textIn, timeText, type KindName } from "../lib/cells.ts";
import { countOf, howsFor, startOf, toFilter, toParts } from "../lib/filters.ts";
import { shownColumns, toShown, viewKind } from "../lib/views.ts";
import { useDb } from "./context.tsx";
import { groupBy } from "./columns.tsx";
import { columnIcon } from "./icons.tsx";
import { DraftRows } from "./relations.tsx";

/** A value that belongs to no row, such as in a filter. `undefined` while it is none. */
export function DraftValue({ column, value, onChange, label = "Value", many }: { column: ColumnInfo; value: Cell | undefined; onChange: (value: Cell | undefined) => void; label?: string; /** Several, also if a cell of this type has one. */ many?: boolean }) {
  const { names } = useDb();
  const kind = likeOf(column);
  const shown = !value ? "" : "Number" in value ? String(value.Number) : "Time" in value ? timeText(value.Time) : textIn(value);
  const [text, setText] = useState(shown);
  if (kind === "Relation") return <DraftRows many={!!many || !relationOf(column)?.one} column={column} value={value} onChange={onChange} label={label} />;
  if (kind === "Checkbox") return <Select aria-label={label} size="sm" value={value && "Yes" in value && value.Yes ? "yes" : "no"} onValueChange={(v) => onChange({ Yes: v === "yes" })} options={[{ value: "yes", label: "Checked" }, { value: "no", label: "Not checked" }]} />;
  if (hasChoices(kind) || hasPeople(kind)) {
    const options = hasChoices(kind) ? column.choices.map((c) => ({ value: c.id as string, label: c.name })) : names.people.map((p) => ({ value: p.id, label: p.name }));
    const ids = idsIn(value);
    if (kind === "Choice" && !many) return <Select aria-label={label} size="sm" placeholder="Choose" searchable={options.length > 10} value={ids[0] ?? ""} onValueChange={(v) => onChange(cellOf(kind, [v]))} options={options} />;
    const chosen = options.filter((o) => ids.includes(o.value)).map((o) => o.label);
    return (
      <MultiSelect label={label} width="fit" options={options} values={ids} onToggle={(id, on) => onChange(cellOf("Choices", on ? [...ids, id] : ids.filter((i) => i !== id)))}>
        <Text as="span" variant={chosen.length ? "body" : "muted"} truncate>{chosen.join(", ") || "Choose"}</Text>
      </MultiSelect>
    );
  }
  const type = kind === "Day" ? "date" : kind === "Time" ? "datetime-local" : "text";
  const read = (t: string): Cell | undefined => {
    if (!t.trim()) return undefined;
    if (kind === "Number") return ((n) => (n === undefined ? undefined : { Number: n }))(readNumber(t));
    if (kind === "Day") return isDay(t) ? { Text: t } : undefined;
    if (kind === "Time") return ((at) => (at === undefined ? undefined : { Time: at }))(readTime(t));
    if (kind === "Link" && !many) return ((l) => (l ? { Text: l } : undefined))(readLink(t));
    return { Text: t };
  };
  return <Input aria-label={label} type={type} size="sm" inputMode={kind === "Number" ? "decimal" : undefined} aria-invalid={!!text.trim() && !read(text)} value={text} onChange={(e) => (setText(e.target.value), onChange(read(e.target.value)))} />;
}
/** The value of a condition. */
function ConditionValue({ part, column, onChange }: { part: FilterCondition<FilterValue>; column: ColumnInfo; onChange: (v: FilterValue | undefined) => void }) {
  const kind = likeOf(column);
  const v = part.value;
  const fixed = v && typeof v === "object" && "Fixed" in v ? v.Fixed : undefined;
  if (part.how === "empty" || part.how === "not_empty") return null;
  if (isDays(kind)) {
    const n = v && typeof v === "object" && "FromToday" in v ? v.FromToday : undefined;
    const known = ["0", "1", "-1", "7", "-7", "30", "-30"];
    const at = n === undefined ? "day" : known.includes(String(n)) ? String(n) : "other";
    const day = fixed && "Time" in fixed ? timeText(fixed.Time).slice(0, 10) : textIn(fixed);
    return (
      <>
        <Select
          aria-label="Which day" size="sm" value={at}
          onValueChange={(x) => onChange(x === "day" ? { Fixed: { Text: day || new Date().toLocaleDateString("sv") } } : { FromToday: x === "other" ? 3 : Number(x) })}
          options={[{ value: "0", label: "Today" }, { value: "1", label: "Tomorrow" }, { value: "-1", label: "Yesterday" }, { value: "7", label: "In 7 days" }, { value: "-7", label: "7 days ago" }, { value: "30", label: "In 30 days" }, { value: "-30", label: "30 days ago" }, { value: "other", label: "Days from today" }, { value: "day", label: "A certain day" }]}
        />
        {at === "other" ? <Input aria-label="Days from today" type="number" size="sm" value={n} min={-36500} max={36500} onChange={(e) => onChange({ FromToday: Math.trunc(Number(e.target.value)) || 0 })} /> : null}
        {at === "day" ? <Input aria-label="Day" type="date" size="sm" value={day} onChange={(e) => onChange(isDay(e.target.value) ? { Fixed: { Text: e.target.value } } : undefined)} /> : null}
      </>
    );
  }
  if (hasPeople(kind))
    return (
      <>
        <Select aria-label="Who" size="sm" value={v === "Me" ? "me" : "these"} onValueChange={(x) => onChange(x === "me" ? "Me" : undefined)} options={[{ value: "me", label: "Whoever looks" }, { value: "these", label: "These people" }]} />
        {v === "Me" ? null : <DraftValue many column={column} value={fixed} onChange={(c) => onChange(c && { Fixed: c })} />}
      </>
    );
  return <DraftValue key={kind} many column={column} value={fixed} onChange={(c) => onChange(c && { Fixed: c })} />;
}

function Panel({ label, icon, on, count, children }: { label: string; icon: ReactNode; on: boolean; count?: number; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="compact" variant={on ? "selectedHighlight" : "quiet"} aria-label={count ? `${label}: ${count}` : label}>
          {icon} {label}{count ? ` ${count}` : ""}
        </Button>
      </PopoverTrigger>
      <PopoverContent size="wide" padding="md" aria-label={label} collisionPadding={8}>
        {open ? children(() => setOpen(false)) : null}
      </PopoverContent>
    </Popover>
  );
}
export function FilterPanel({ view }: { view: ViewInfo }) {
  const { setView } = useDb();
  const n = countOf(view.filter);
  return (
    <Panel label="Filter" icon={<ListFilter />} on={!!n} count={n}>
      {() => <Conditions filter={view.filter} onChange={(filter) => setView(view.id, { filter })} />}
    </Panel>
  );
}
function Conditions({ filter, onChange }: { filter: Filter | null; onChange: (f: Filter | null) => void }) {
  const { columns } = useDb();
  // What is not finished yet stays here, and is not saved.
  const [parts, setParts] = useState<FilterGroup<FilterValue>>(() => toParts(filter, columns));
  const fields = useMemo((): FilterField[] => columns.flatMap((c) => ((hows) => (hows.length ? [{ id: c.id, name: c.name, icon: columnIcon(c), hows }] : []))(howsFor(likeOf(c)))), [columns]);
  const of = (id: string) => columns.find((c) => c.id === id);
  return (
    <Stack gap="sm">
      {parts.parts.length ? null : <Text variant="muted">All rows are shown. Add a condition to see only some.</Text>}
      <FilterEditor
        fields={fields}
        value={parts}
        onChange={(next) => (setParts(next), onChange(toFilter(next)))}
        start={(f) => startOf(of(f)!)}
        withHow={(c, how) => ({ ...c, how })}
        valueOf={(c, change) => ((column) => (column ? <ConditionValue key={`${c.field} ${likeOf(column)}`} part={c} column={column} onChange={change} /> : null))(of(c.field))}
      />
    </Stack>
  );
}
export function SortPanel({ view }: { view: ViewInfo }) {
  const { columns, setView } = useDb();
  const { sort } = view;
  const all = columns.filter(canSort);
  const free = all.filter((c) => !sort.some((s) => s.column === c.id));
  const save = (next: typeof sort) => setView(view.id, { sort: next });
  return (
    <Panel label="Sort" icon={<ArrowDown />} on={!!sort.length} count={sort.length}>
      {() => (
        <Stack gap="sm">
          {sort.length ? null : <Text variant="muted">The rows have the order in which you put them.</Text>}
          {sort.map((s, i) => (
            <Stack key={s.column} direction="row" gap="xs" align="center" role="group" aria-label={`Sorted by ${i + 1}`}>
              <Stack grow>
                <Select aria-label="Property" size="sm" value={s.column} onValueChange={(column) => save(sort.with(i, { ...s, column }))} options={all.filter((c) => c.id === s.column || free.includes(c)).map((c) => ({ value: c.id, label: c.name, icon: columnIcon(c) }))} />
              </Stack>
              <Select aria-label="Direction" size="sm" span="sm" value={s.down ? "down" : "up"} onValueChange={(d) => save(sort.with(i, { ...s, down: d === "down" }))} options={[{ value: "up", label: "Up" }, { value: "down", label: "Down" }]} />
              <IconButton label="This one counts more" disabled={!i} onClick={() => save(sort.with(i - 1, s).with(i, sort[i - 1]!))}><ArrowUp /></IconButton>
              <IconButton label={`Do not sort by ${columns.find((c) => c.id === s.column)?.name ?? "it"}`} onClick={() => save(sort.toSpliced(i, 1))}><X /></IconButton>
            </Stack>
          ))}
          <Stack direction="row">
            <Button size="compact" variant="quiet" disabled={!free.length || sort.length >= 5} onClick={() => save([...sort, { column: free[0]!.id, down: false }])}><Plus /> Add property</Button>
          </Stack>
        </Stack>
      )}
    </Panel>
  );
}
const PERIODS = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["year", "Year"]] as const;
/** By what a table, list or gallery is grouped, or what the columns of a board are. */
export function GroupPanel({ view }: { view: ViewInfo }) {
  const { columns, setView } = useDb();
  const { group } = view;
  const board = viewKind(view.kind) === "Board";
  const c = columns.find((x) => x.id === group?.column);
  return (
    <Panel label="Group" icon={<Rows3 />} on={!!group}>
      {() => (
        <Stack gap="md">
          <Stack gap="xs">
            <Text variant="subheading">{board ? "Columns of the board" : "Group by"}</Text>
            <Select
              aria-label="Group by" size="sm" value={group?.column ?? ""} placeholder="Choose"
              onValueChange={(id) => setView(view.id, { group: id ? groupBy(columns.find((x) => x.id === id)!) : null })}
              options={[...(board ? [] : [{ value: "", label: "Nothing" }]), ...columns.filter(canGroup).map((x) => ({ value: x.id as string, label: x.name, icon: columnIcon(x) }))]}
            />
          </Stack>
          {group && c && isDays(likeOf(c)) ? (
            <ButtonGroup aria-label="By" width="full">
              {PERIODS.map(([by, name]) => <Button key={by} size="compact" variant={(group.by ?? "day") === by ? "selectedHighlight" : "outline"} aria-pressed={(group.by ?? "day") === by} onClick={() => setView(view.id, { group: { ...group, by } })}>{name}</Button>)}
            </ButtonGroup>
          ) : null}
          {group && c && (hasChoices(likeOf(c)) || likeOf(c) === "Checkbox") ? (
            <CheckRows label="Groups"><CheckRow whole label="Hide groups without rows" done={group.hide_empty} onDone={(hide_empty) => setView(view.id, { group: { ...group, hide_empty } })}>Hide groups without rows</CheckRow></CheckRows>
          ) : null}
        </Stack>
      )}
    </Panel>
  );
}
/** Which properties a view shows, and what else it needs. */
export function PropertiesPanel({ view }: { view: ViewInfo }) {
  const { columns, info, setView, ask } = useDb();
  const shown = shownColumns(view, columns);
  const pick = (names: KindName[]) => columns.filter((c) => names.includes(likeOf(c))).map((c) => ({ value: c.id as string, label: c.name }));
  const calendar = typeof view.kind === "object" && "Calendar" in view.kind ? view.kind.Calendar : undefined;
  const gallery = typeof view.kind === "object" && "Gallery" in view.kind ? view.kind.Gallery : undefined;
  const DAYS: KindName[] = ["Day", "Time", "CreatedAt", "EditedAt"];
  return (
    <Panel label="Properties" icon={<SlidersHorizontal />} on={false}>
      {(close) => (
        <Stack gap="md">
          {calendar ? (
            <Stack direction="row" gap="sm">
              <Stack grow gap="xs"><Text variant="subheading">From</Text><Select aria-label="From" size="sm" value={calendar.from} onValueChange={(from) => setView(view.id, { kind: { Calendar: { ...calendar, from } } })} options={pick(DAYS)} /></Stack>
              <Stack grow gap="xs"><Text variant="subheading">To</Text><Select aria-label="To" size="sm" value={calendar.to ?? ""} onValueChange={(to) => setView(view.id, { kind: { Calendar: { ...calendar, to: to || null } } })} options={[{ value: "", label: "Only one day" }, ...pick(DAYS).filter((o) => o.value !== calendar.from)]} /></Stack>
            </Stack>
          ) : null}
          {gallery ? <Stack gap="xs"><Text variant="subheading">Picture</Text><Select aria-label="Picture" size="sm" value={gallery.picture ?? ""} onValueChange={(p) => setView(view.id, { kind: { Gallery: { picture: p || null } } })} options={[{ value: "", label: "The first in the text" }, ...pick(["Files"])]} /></Stack> : null}
          {columns.length > 1 ? (
            <CheckRows label="Shown in this view">
              {columns.slice(1).map((c) => {
                const on = shown.some((s) => s.column.id === c.id);
                return (
                  <CheckRow key={c.id} whole label={c.name} done={on} onDone={(yes) => setView(view.id, { columns: toShown(yes ? [...shown, { column: c, width: 0 }] : shown.filter((s) => s.column.id !== c.id)) })}>
                    <Text as="span" truncate>{c.name}</Text>
                  </CheckRow>
                );
              })}
            </CheckRows>
          ) : <Text variant="muted">There is only the title so far.</Text>}
          <Stack direction="row" gap="xs" wrap>
            <Button size="compact" variant="quiet" onClick={() => (close(), ask({ is: "add", view }))}><Plus /> New property</Button>
            {info.deleted.length ? <Button size="compact" variant="quiet" onClick={() => (close(), ask({ is: "deleted" }))}>Deleted properties {info.deleted.length}</Button> : null}
          </Stack>
        </Stack>
      )}
    </Panel>
  );
}
