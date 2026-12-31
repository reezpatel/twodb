import { useQuery } from "@tanstack/react-query";
import { codeOf, messageOf, newId, useToasts } from "@twodb/app-kit";
import {
  Alert, Button, ColorDot, ColorPicker, Dialog, DialogContent, DialogHeader, DialogTitle, DropdownMenuItem, DropdownMenuSeparator, Disclosure, Field, FormDialog, IconButton, Input, moved, Popover, PopoverContent, PopoverTrigger, Row, Rows, Select, Stack, Text,
} from "@twodb/blocks";
import { ArrowDown, ArrowDownAZ, ArrowLeft, ArrowRight, ArrowUp, ArrowUpAZ, EyeOff, Pencil, Plus, RotateCcw, Rows3, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { ChoiceInfo, ColumnInfo, ColumnKind, ColumnPreview, ColumnStep, ViewInfo } from "../api/folio.ts";
import { canGroup, canSort, hasChoices, idsIn, isCalculated, isDays, KIND_NAMES, kindOf, likeOf, NEW_KINDS, plainKind, relationOf, type KindName } from "../lib/cells.ts";
import { between, spread } from "../lib/order.ts";
import { today } from "../lib/rows.ts";
import { byPlace, freeName, shownColumns, toShown } from "../lib/views.ts";
import { count, daysLeft, list } from "../lib/words.ts";
import { put } from "../lib/tree.ts";
import { useFolio } from "../parts/context.tsx";
import { scoped } from "../parts/data.ts";
import { FormulaField, RelationFields, RollupFields, type Links, type Rolls } from "./calculated.tsx";
import { nextColor, useDb } from "./context.tsx";
import { columnIcon, kindIcon } from "./icons.tsx";
import { useDatabaseName } from "./relations.tsx";

/** What a dialog is about. */
export type Asking =
  | { is: "add"; kind?: KindName; /** Shows it there, behind this column. */ view?: ViewInfo; behind?: string; done?: (column: ColumnInfo) => void }
  | { is: "change"; column: ColumnInfo }
  | { is: "delete" | "undo"; column: ColumnInfo }
  | { is: "deleted" }
  | { is: "sql" };

export function ColumnDialogs({ asking, onClose }: { asking?: Asking; onClose: () => void }) {
  if (!asking) return null;
  if (asking.is === "deleted") return <DeletedColumns onClose={onClose} />;
  if (asking.is === "sql") return <DatabaseInSql onClose={onClose} />;
  if (asking.is === "add") return <ColumnDialog asking={asking} onClose={onClose} />;
  if (asking.is === "change") return <ColumnDialog column={asking.column} onClose={onClose} />;
  return <Changing column={asking.column} step={asking.is === "delete" ? "Delete" : "Undo"} onClose={onClose} onDone={onClose} />;
}

//== What is lost
const NOUN: Partial<Record<KindName, string>> = { Number: "a number", Day: "a day", Time: "a time", Link: "an address", Checkbox: "yes or no", Relation: "the titles of rows there" };
export function lostText(p: ColumnPreview, step: ColumnStep, column: ColumnInfo): string {
  if (step === "Undo") return p.lost ? `${count(p.lost, "value")} ${p.lost === 1 ? "was" : "were"} written since the change and will be lost.` : "Nothing will be lost.";
  if (isCalculated(kindOf(column.settings))) return step === "Delete" ? "Its results will be gone. They can be calculated again." : isCalculated(kindOf(step.Convert)) ? "It is calculated anew in each row." : "Its results are not kept. The property starts empty.";
  if (!p.lost) return step === "Delete" ? "No row has a value here." : p.filled ? `All ${count(p.filled, "value")} can be kept.` : "There are no values yet, so nothing is lost.";
  if (step === "Delete") return kindOf(column.settings) === "Relation" ? `The links of ${count(p.lost, "row")} will be gone. The rows themselves stay.` : `${count(p.lost, "value")} will be gone.`;
  const to = kindOf(step.Convert);
  const from = kindOf(column.settings);
  const of = `${p.lost.toLocaleString("en")} of ${count(p.filled, "value")}`;
  if (from === "Text" && NOUN[to]) return `${of} ${p.lost === 1 ? "is" : "are"} not ${NOUN[to]} and will be empty.`;
  if (from === "Choices" && to === "Choice") return `${of} ${p.lost === 1 ? "has" : "have"} several choices. Only the first one stays.`;
  if (from === "Time" && to === "Day") return `${of} will lose the time of the day.`;
  return `${of} will be lost.`;
}
/** Says what a change does to the values, and does it only after the user has agreed. If more would be lost by then, it asks again. */
function Changing({ column, step, before, onClose, onDone }: { column: ColumnInfo; step: ColumnStep; /** Done first, such as another name. */ before?: () => Promise<unknown>; onClose: () => void; onDone: () => void }) {
  const { host, pages, space } = useFolio();
  const { again, table, ask } = useDb();
  const { toast } = useToasts();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // What was just written counts too.
  const preview = useQuery({ queryKey: scoped(space.id, ["preview", column.id, step]), queryFn: async () => (await table.flush(), host.call("folio.column.preview", { id: column.id, step })), gcTime: 0, staleTime: 0 });
  const p = preview.data;
  const { id } = column;
  const undo = () =>
    void (async () => {
      await table.flush();
      const { lost } = await host.call("folio.column.preview", { id, step: "Undo" });
      // Something was written since, so the user has to know.
      if (lost) return ask({ is: "undo", column });
      await host.call("folio.column.undo", { id, agreed: 0 });
      await Promise.all([again(), table.reread()]);
    })().catch((e) => toast(messageOf(e), { tone: "error" }));
  const run = async () => {
    if (!p) return;
    setBusy(true);
    setError(undefined);
    try {
      await before?.();
      if (step === "Delete") await host.call("folio.column.delete", { id, agreed: p.lost });
      else if (step === "Undo") await host.call("folio.column.undo", { id, agreed: p.lost });
      else await host.call("folio.column.convert", { id, to: step.Convert, agreed: p.lost });
      await Promise.all([again(), table.reread()]);
      if (step === "Undo") toast(`“${column.name}” is as it was before.`);
      else toast(step === "Delete" ? `“${column.name}” was deleted. It can come back for 30 days.` : `“${column.name}” has another type now.`, { action: { label: "Undo", run: undo } });
      onDone();
    } catch (e) {
      if (codeOf(e) === "folio.more_lost") {
        setError("Somebody has changed values meanwhile, so more would be lost now. Look at it again.");
        await preview.refetch();
      } else pages.o.onError(e), setError(messageOf(e));
    }
    setBusy(false);
  };
  const [title, submit] =
    step === "Delete" ? [`Delete “${column.name}”?`, "Delete"]
    : step === "Undo" ? [`Undo the change of “${column.name}”?`, "Undo"]
    : [`Change “${column.name}” to ${(KIND_NAMES[kindOf(step.Convert)] ?? "").toLowerCase()}?`, p?.lost ? "Change it anyway" : "Change"];
  return (
    <FormDialog open onOpenChange={onClose} title={title} submitLabel={submit} submitVariant={p?.lost ? "danger" : "primary"} busy={busy} submitDisabled={!p || preview.isFetching} error={error ?? (preview.error && !p ? messageOf(preview.error) : undefined)} onSubmit={() => void run()}>
      {p ? (
        <Stack gap="sm">
          <Text type={p.lost ? "body-bold" : "body"}>{lostText(p, step, column)}</Text>
          {p.examples.length && p.lost ? <Text variant="muted" wrap="anywhere">Such as: {p.examples.map((x) => `“${x}”`).join(", ")}{p.lost > p.examples.length ? ", …" : ""}</Text> : null}
          {p.other_side && (step !== "Undo" || kindOf(column.settings) === "Relation") ? <Text wrap="anywhere">Its other side goes too: the property “{p.other_side.column}” of “{p.other_side.database}”.</Text> : null}
          {p.used_by.length && step !== "Undo" ? <Text variant="muted" wrap="anywhere">Used by {list(p.used_by.map((u) => `“${u}”`))}. Views leave it out, formulas and rollups say that it is missing.</Text> : null}
          {step === "Undo" ? null : <Text variant="hint">{p.filled ? "Rows in the trash count too, as they can come back. " : ""}You can undo this for 30 days, in the menu of the property{step === "Delete" ? " or under “Deleted properties”" : ""}.</Text>}
        </Stack>
      ) : preview.error ? null : (
        <Text variant="muted">Looking at the values…</Text>
      )}
    </FormDialog>
  );
}
function DeletedColumns({ onClose }: { onClose: () => void }) {
  const { host } = useFolio();
  const { info, again, tried, table } = useDb();
  const [busy, setBusy] = useState(false);
  const back = async (c: ColumnInfo) => {
    setBusy(true);
    await tried(() => host.call("folio.column.undo", { id: c.id, agreed: 0 }));
    await Promise.all([again(), table.reread()]);
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>Deleted properties</DialogTitle>
        </DialogHeader>
        {info.deleted.length ? (
          <Rows>
            {info.deleted.map((c) => (
              <Row key={c.id} media={columnIcon(c)} title={c.name} description={[KIND_NAMES[kindOf(c.settings)], c.undo_until ? daysLeft(c.undo_until) : ""].filter(Boolean).join(" · ")} actions={<Button size="compact" variant="secondary" disabled={busy} aria-label={`Bring back ${c.name}`} onClick={() => void back(c)}>Bring back</Button>} />
            ))}
          </Rows>
        ) : (
          <Text variant="muted">There is none. Deleted properties stay here for 30 days.</Text>
        )}
      </DialogContent>
    </Dialog>
  );
}

//== Making and changing
interface Draft {
  name: string;
  kind: KindName;
  decimals: string;
  unit: string;
  choices: ChoiceInfo[];
  links: Links;
  rolls: Rolls;
  text: string;
  sqlName: string;
}
const draftOf = (c: ColumnInfo): Draft => {
  const n = typeof c.settings === "object" && "Number" in c.settings ? c.settings.Number : undefined;
  const [relation, rollup, formula] = [relationOf(c), typeof c.settings === "object" && "Rollup" in c.settings ? c.settings.Rollup : undefined, typeof c.settings === "object" && "Formula" in c.settings ? c.settings.Formula : undefined];
  return { ...empty(kindOf(c.settings)), name: c.name, decimals: String(n?.decimals ?? 0), unit: n?.unit ?? "", choices: c.choices.toSorted(byPlace), sqlName: c.sql_name, ...(relation ? { links: { ...relation } } : {}), ...(rollup ? { rolls: { ...rollup } } : {}), ...(formula ? { text: formula.text } : {}) };
};
const empty = (kind: KindName): Draft => ({ name: "", kind, decimals: "0", unit: "", choices: [], links: { database: "", one: false, other: newId<"Column">() }, rolls: { relation: "", column: "", how: "" }, text: "", sqlName: "" });
const settingsOf = (d: Draft): ColumnKind =>
  d.kind === "Title" ? "Title"
  : d.kind === "Number" ? { Number: { decimals: Number(d.decimals), unit: d.unit.trim() } }
  : d.kind === "Relation" ? { Relation: { database: d.links.database, other: d.links.other, one: d.links.one } }
  : d.kind === "Rollup" ? { Rollup: { ...d.rolls } }
  : d.kind === "Formula" ? { Formula: { text: d.text } }
  : plainKind(d.kind);
/** Something has to be chosen first. */
const isUnfinished = (d: Draft) => (d.kind === "Relation" ? !d.links.database : d.kind === "Rollup" ? !d.rolls.relation || !d.rolls.column || !d.rolls.how : d.kind === "Formula" ? !d.text.trim() : false);

function ColumnDialog({ column, asking, onClose }: { column?: ColumnInfo; asking?: Extract<Asking, { is: "add" }>; onClose: () => void }) {
  const { host, pages } = useFolio();
  const { id, columns, again, setView } = useDb();
  const [start] = useState<Draft>(() => (column ? draftOf(column) : empty(asking?.kind ?? "Text")));
  const [d, setD] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [step, setStep] = useState<"convert" | ChoiceInfo[]>();
  const set = (part: Partial<Draft>) => setD((old) => ({ ...old, ...part }));
  const others = columns.filter((c) => c.id !== column?.id).map((c) => c.name);
  const nameOfDatabase = useDatabaseName();
  const usual = d.kind === "Relation" && d.links.database ? nameOfDatabase(d.links.database) : KIND_NAMES[d.kind]!;
  const name = d.name.trim() || (column ? "" : freeName(usual, others));
  const settings = settingsOf(d);
  const sqlName = d.sqlName.trim().toLowerCase();
  const converts = !!column && d.kind !== start.kind;
  const withChoices = hasChoices(d.kind) && (!column || (hasChoices(start.kind) && !converts));

  /** The choices as they are to be, with those that others made meanwhile. */
  const saveChoices = async () => {
    if (!column || !withChoices || JSON.stringify(d.choices) === JSON.stringify(start.choices)) return;
    const now = (await host.call("folio.database.get", { id })).columns.find((c) => c.id === column.id)?.choices ?? [];
    const [had, there, mine] = [new Set(start.choices.map((c) => c.id)), new Set(now.map((c) => c.id)), new Set(d.choices.map((c) => c.id))];
    const all = [...d.choices.filter((c) => !had.has(c.id) || there.has(c.id)), ...now.filter((c) => !had.has(c.id) && !mine.has(c.id))];
    const places = spread(undefined, undefined, all.length);
    await host.call("folio.column.choices", { column: column.id, choices: all.map((c, i) => ({ ...c, name: c.name.trim(), place: places[i]! })) });
  };
  const saveRest = async () => {
    const same = JSON.stringify(settings) === JSON.stringify(settingsOf(start));
    if (column && (name !== start.name || sqlName !== start.sqlName || (!same && !converts))) await host.call("folio.column.change", { id: column.id, name, sql_name: sqlName === start.sqlName ? null : sqlName, settings: same || converts ? null : settings });
    await saveChoices();
  };
  const save = async () => {
    setError(undefined);
    if (d.choices.some((c) => !c.name.trim())) return setError("A choice needs a name.");
    if (new Set(d.choices.map((c) => c.name.trim().toLowerCase())).size < d.choices.length) return setError("Two choices have the same name.");
    if (converts) return setStep("convert");
    const gone = withChoices && column ? start.choices.filter((c) => !d.choices.some((x) => x.id === c.id)) : [];
    if (gone.length && step === undefined) return setStep(gone);
    setBusy(true);
    try {
      if (column) await saveRest();
      else {
        const made = await host.call("folio.column.add", { database: id, column: { id: newId<"Column">(), name, settings, place: between(columns.slice(1).at(-1)?.place) } });
        if (d.choices.length) await host.call("folio.column.choices", { column: made.id, choices: d.choices.map((c, i, all) => ({ ...c, name: c.name.trim(), place: spread(undefined, undefined, all.length)[i]! })) });
        await again();
        const view = asking?.view;
        // A view that shows all columns has it already, at the end.
        if (view && (view.columns.length || asking.behind)) {
          const all = shownColumns(view, columns);
          const at = all.findIndex((s) => s.column.id === asking.behind);
          // Linked with itself, a database has got the other side too.
          const other = d.kind === "Relation" && d.links.database === id ? (await host.call("folio.database.get", { id })).columns.find((c) => c.id === d.links.other) : undefined;
          setView(view.id, { columns: toShown(all.toSpliced(at < 0 ? all.length : at + 1, 0, ...[made, ...(other ? [other] : [])].map((column) => ({ column, width: 0 })))) });
        }
        asking?.done?.(made);
      }
      await again();
      onClose();
    } catch (e) {
      pages.o.onError(e);
      setError(messageOf(e));
    }
    setBusy(false);
  };
  if (step === "convert") return <Changing column={column!} step={{ Convert: settings }} before={name !== start.name || sqlName !== start.sqlName ? () => host.call("folio.column.change", { id: column!.id, name, sql_name: sqlName === start.sqlName ? null : sqlName }) : undefined} onClose={() => setStep(undefined)} onDone={onClose} />;
  if (step) return <GoneChoices column={column!} gone={step} onClose={() => setStep(undefined)} onAgree={() => save()} busy={busy} error={error} />;
  return (
    <FormDialog open size={d.kind === "Formula" ? "lg" : undefined} onOpenChange={onClose} title={column ? `Property “${column.name}”` : "New property"} submitLabel={column ? (converts ? "Next" : "Save") : "Add"} busy={busy} submitDisabled={!name || isUnfinished(d)} error={error} onSubmit={() => void save()}>
      <Field label="Name">
        <Input value={d.name} placeholder={column ? undefined : name} maxLength={200} autoFocus={d.kind !== "Formula" || !column} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      {d.kind === "Title" ? null : (
        <Field label="Type" hint={converts ? "In the next step you see what happens to the values." : undefined}>
          <Select value={d.kind} onValueChange={(k) => set({ kind: k as KindName })} options={NEW_KINDS.map((k) => ({ value: k, label: KIND_NAMES[k]!, icon: kindIcon(k) }))} />
        </Field>
      )}
      {d.kind === "Number" ? (
        <Stack direction="row" gap="md">
          <Stack grow>
            <Field label="Decimals">
              <Select value={d.decimals} onValueChange={(decimals) => set({ decimals })} options={Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: String(i) }))} />
            </Field>
          </Stack>
          <Stack grow>
            <Field label="Unit">
              <Input value={d.unit} placeholder="Such as € or kg" maxLength={20} onChange={(e) => set({ unit: e.target.value })} />
            </Field>
          </Stack>
        </Stack>
      ) : null}
      {d.kind === "Relation" ? <RelationFields isNew={!column || converts} value={d.links} onChange={(links) => set({ links })} /> : null}
      {d.kind === "Rollup" ? <RollupFields value={d.rolls} onChange={(rolls) => set({ rolls })} /> : null}
      {d.kind === "Formula" ? <FormulaField value={d.text} column={column} onChange={(text) => set({ text })} onSubmit={() => name && !isUnfinished(d) && !busy && void save()} /> : null}
      {withChoices ? <ChoicesEditor choices={d.choices} onChange={(choices) => set({ choices })} /> : null}
      {column ? (
        <Disclosure label="For own SQL">
          <Field label="Name in SQL" hint="It stays when the property gets another name. Queries that use the old one have to be changed.">
            <Input value={d.sqlName} maxLength={60} spellCheck={false} autoCapitalize="off" onChange={(e) => set({ sqlName: e.target.value })} />
          </Field>
        </Disclosure>
      ) : null}
    </FormDialog>
  );
}
/** What the database is called in own SQL. */
function DatabaseInSql({ onClose }: { onClose: () => void }) {
  const { host, pages } = useFolio();
  const { id, info, again } = useDb();
  const [name, setName] = useState(info.sql_name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await host.call("folio.database.change", { id, sql_name: name.trim().toLowerCase() });
      await again();
      onClose();
    } catch (e) {
      pages.o.onError(e);
      setError(messageOf(e));
    }
    setBusy(false);
  };
  return (
    <FormDialog open onOpenChange={onClose} title="Name in SQL" submitLabel="Save" busy={busy} submitDisabled={!name.trim()} error={error} onSubmit={() => void save()}>
      <Field label="Name in SQL" hint="Queries that use the old name have to be changed.">
        <Input value={name} maxLength={60} autoFocus spellCheck={false} autoCapitalize="off" onChange={(e) => setName(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
/** Names, colors and order of the choices. */
function ChoicesEditor({ choices, onChange }: { choices: ChoiceInfo[]; onChange: (choices: ChoiceInfo[]) => void }) {
  const [last, setLast] = useState<string>();
  const put = (i: number, part: Partial<ChoiceInfo>) => onChange(choices.with(i, { ...choices[i]!, ...part }));
  const step = (i: number, by: -1 | 1) => onChange(moved(choices, choices[i]!.id, by < 0 ? choices[i - 1]!.id : (choices[i + 2]?.id ?? null)));
  const add = () => {
    const id = newId<"Choice">();
    setLast(id);
    onChange([...choices, { id, name: "", color: nextColor(choices), place: "" }]);
  };
  return (
    <Stack gap="xs" role="group" aria-label="Choices">
      <Text variant="subheading">Choices</Text>
      {choices.map((c, i) => {
        const name = c.name || `choice ${i + 1}`;
        return (
          <Stack key={c.id} direction="row" gap="xs" align="center">
            <Popover>
              <PopoverTrigger asChild>
                <IconButton label={`Color of ${name}`}><ColorDot color={c.color} /></IconButton>
              </PopoverTrigger>
              <PopoverContent size="sm" aria-label={`Color of ${name}`}>
                <ColorPicker value={c.color} label={`Color of ${name}`} onChange={(color) => put(i, { color })} />
              </PopoverContent>
            </Popover>
            <Input
              aria-label={`Name of choice ${i + 1}`}
              value={c.name}
              maxLength={200}
              autoFocus={c.id === last}
              onChange={(e) => put(i, { name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                if (c.name.trim()) add();
              }}
            />
            <IconButton label={`Move ${name} up`} disabled={!i} onClick={() => step(i, -1)}><ArrowUp /></IconButton>
            <IconButton label={`Move ${name} down`} disabled={i === choices.length - 1} onClick={() => step(i, 1)}><ArrowDown /></IconButton>
            <IconButton label={`Remove ${name}`} onClick={() => onChange(choices.filter((x) => x.id !== c.id))}><X /></IconButton>
          </Stack>
        );
      })}
      <Stack direction="row">
        <Button type="button" size="compact" variant="quiet" onClick={add}><Plus /> Choice</Button>
      </Stack>
    </Stack>
  );
}
/** Choices have no undo on the server, so this says how many rows have them. */
function GoneChoices({ column, gone, onAgree, onClose, busy, error }: { column: ColumnInfo; gone: ChoiceInfo[]; onAgree: () => Promise<void>; onClose: () => void; busy: boolean; error?: string }) {
  const { host, space } = useFolio();
  const { id } = useDb();
  const groups = useQuery({ queryKey: scoped(space.id, ["preview", "choices", column.id]), gcTime: 0, queryFn: () => host.call("folio.row.groups", { database: id, filter: null, group: { column: column.id, by: null, hide_empty: true }, totals: [], today: today() }) });
  const rows = (c: ChoiceInfo) => groups.data?.find((g) => idsIn(g.value)[0] === c.id)?.rows ?? 0;
  const all = gone.reduce((n, c) => n + rows(c), 0);
  return (
    <FormDialog open onOpenChange={onClose} title={`Remove ${gone.length === 1 ? `the choice “${gone[0]!.name}”` : `${gone.length} choices`}?`} submitLabel="Remove" submitVariant={all ? "danger" : "primary"} busy={busy} submitDisabled={!groups.data} error={error ?? (groups.error ? messageOf(groups.error) : undefined)} onSubmit={() => void onAgree()}>
      {groups.data ? (
        <Stack gap="sm">
          {gone.map((c) => <Text key={c.id} wrap="anywhere">{`“${c.name}”: ${rows(c) ? `${count(rows(c), "row")} will lose it` : "no row has it"}.`}</Text>)}
          {all ? <Alert tone="warning">This cannot be undone.</Alert> : null}
        </Stack>
      ) : (
        <Text variant="muted">Looking at the rows…</Text>
      )}
    </FormDialog>
  );
}

//== The menu of a column
export function ColumnMenu({ column, view }: { column: ColumnInfo; /** In a table: also about showing it. */ view?: ViewInfo }) {
  const { host } = useFolio();
  const { columns, setView, ask, again, tried } = useDb();
  const isTitle = column.settings === "Title";
  const rest = columns.slice(1);
  const shown = view ? shownColumns(view, columns) : [];
  const at = view ? shown.findIndex((s) => s.column.id === column.id) : rest.findIndex((c) => c.id === column.id) + 1;
  const last = view ? shown.length - 1 : rest.length;
  const step = (by: -1 | 1) => {
    if (view) return setView(view.id, { columns: toShown(shown.toSpliced(at, 1).toSpliced(at + by, 0, shown[at]!)) });
    const i = at - 1;
    const places = put(rest, column.id, by < 0 ? rest[i - 1]!.id : rest[i + 2]?.id);
    void tried(async () => {
      for (const [id, place] of places) await host.call("folio.column.change", { id, place });
      await again();
    });
  };
  const sort = (down: boolean) => view && setView(view.id, { sort: [{ column: column.id, down }, ...view.sort.filter((s) => s.column !== column.id)].slice(0, 5) });
  const sorted = view?.sort[0]?.column === column.id ? view.sort[0] : undefined;
  return (
    <>
      <DropdownMenuItem onSelect={() => ask({ is: "change", column })}><Pencil /> {isTitle ? "Rename" : "Edit the property"}</DropdownMenuItem>
      {view && canSort(column) ? (
        <>
          <DropdownMenuSeparator />
          {sorted && !sorted.down ? null : <DropdownMenuItem onSelect={() => sort(false)}><ArrowDownAZ /> Sort up</DropdownMenuItem>}
          {sorted?.down ? null : <DropdownMenuItem onSelect={() => sort(true)}><ArrowUpAZ /> Sort down</DropdownMenuItem>}
          {sorted ? <DropdownMenuItem onSelect={() => setView(view.id, { sort: view.sort.slice(1) })}><X /> Do not sort by it</DropdownMenuItem> : null}
          {!canGroup(column) ? null : view.group?.column === column.id ? (
            <DropdownMenuItem onSelect={() => setView(view.id, { group: null })}><Rows3 /> Do not group by it</DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => setView(view.id, { group: groupBy(column) })}><Rows3 /> Group by it</DropdownMenuItem>
          )}
        </>
      ) : null}
      {isTitle ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={at <= 1} onSelect={() => step(-1)}>{view ? <ArrowLeft /> : <ArrowUp />} {view ? "Move left" : "Move up"}</DropdownMenuItem>
          <DropdownMenuItem disabled={at >= last} onSelect={() => step(1)}>{view ? <ArrowRight /> : <ArrowDown />} {view ? "Move right" : "Move down"}</DropdownMenuItem>
          {view ? <DropdownMenuItem onSelect={() => setView(view.id, { columns: toShown(shown.filter((s) => s.column.id !== column.id)) })}><EyeOff /> Hide in this view</DropdownMenuItem> : null}
        </>
      )}
      {view ? <DropdownMenuItem onSelect={() => ask({ is: "add", view, behind: column.id })}><Plus /> New property after it</DropdownMenuItem> : null}
      {isTitle ? null : (
        <>
          <DropdownMenuSeparator />
          {column.undo_until && column.undo_until > Date.now() ? <DropdownMenuItem onSelect={() => ask({ is: "undo", column })}><RotateCcw /> Undo the change of type</DropdownMenuItem> : null}
          <DropdownMenuItem variant="destructive" onSelect={() => ask({ is: "delete", column })}><Trash2 /> Delete</DropdownMenuItem>
        </>
      )}
    </>
  );
}
/** Days are grouped by month at first, as there may be many. */
export const groupBy = (c: ColumnInfo) => ({ column: c.id, by: isDays(likeOf(c)) ? "month" : null, hide_empty: false });
