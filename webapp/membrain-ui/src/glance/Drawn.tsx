import {
  Alert, Badge, BarChart, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, CheckRow, CheckRows, Divider, EmptyState, Field, Figure, Figures, Grid, Input, Lines, Markdown, Meter, MultiSelect, Property, PropertyList, PropertyValue, Select, Stack, Table, TableBody,
  TableCell, TableHead, TableHeader, TableRow, Text, Textarea, type GridProps,
} from "@twodb/blocks";
import { ExternalLink } from "lucide-react";
import { memo, useMemo, useState, type ReactNode } from "react";
import type { PressInfo } from "../api/membrain.ts";
import { childrenOf, contextOf, get, labelled, pathIn, placeOf, rowsOf, text, value, type Component, type Data } from "../lib/surface.ts";

export interface Control {
  /** `at` is the place of the control on the screen. `changed` is for a box or a choice that is sent at once. */
  act: (at: string, event: { name: string; context: Record<string, unknown> }, changed?: { place: string; value: unknown }) => void;
  enter: (place: string, value: unknown) => void;
  /** Of the last press of this control. `sent`: the server has not said anything about it. */
  stateOf: (at: string) => PressInfo | "sent" | undefined;
}
interface Around {
  parts: ReadonlyMap<string, Component>;
  data: Data;
  control: Control;
  openPage: (address: string) => void;
}

/** Draws the components of a surface with Blocks. What the server lets through is only this list; see `CATALOG` in `membrain-core`. */
export function Drawn(props: Around) {
  return <One id="root" base="" at="root" around={props} deep={0} />;
}
type Tone = "neutral" | "info" | "success" | "warning" | "danger";
const toneOf = (v: unknown): Tone => (["info", "success", "warning", "danger"].includes(v as string) ? (v as Tone) : "neutral");
const gapOf = (v: unknown) => ({ sm: "sm", lg: "xl" } as const)[v as string] ?? "md";
const columnsOf = (v: unknown): GridProps["columns"] => (v === undefined ? "auto-md" : (v as number) <= 1 ? 1 : (v as number) === 2 ? "up-to-2" : (v as number) === 3 ? "up-to-3" : (v as number) === 4 ? "up-to-4" : "up-to-6");
const isBusy = (s: PressInfo | "sent" | undefined) => s === "sent" || s?.state === "working";

function One({ id, base, at, around, deep }: { id: string; base: string; at: string; around: Around; deep: number }): ReactNode {
  const { parts, data, control, openPage } = around;
  const c = parts.get(id);
  if (!c || deep > 40) return null;
  const v = (name: string) => value(c[name], data, base);
  const t = (name: string) => text(v(name));
  const optional = (name: string) => t(name) || undefined;
  const child = (id: string, base: string, key: string) => <One key={key} id={id} base={base} at={`${at} ${key}`} around={around} deep={deep + 1} />;
  const children = () => childrenOf(c["children"], data, base);
  const place = () => placeOf(pathIn(c["value"]) ?? "", base);
  switch (c.component) {
    case "Column":
      return <Stack gap={gapOf(c["gap"])}>{children().map((x) => child(x.id, x.base, x.key))}</Stack>;
    case "Row": {
      const wide = (id: string) => ["TextField", "NumberField", "DateField", "Choice", "Card", "Table", "Chart", "Progress", "KeyValue", "List"].includes(parts.get(id)?.component ?? "");
      return (
        <Stack direction="row" gap={gapOf(c["gap"])} align="center" wrap justify={(c["justify"] as "start") ?? "start"}>
          {children().map((x) => (
            <Stack key={x.key} grow={wide(x.id) ? "wide" : false}>
              {child(x.id, x.base, x.key)}
            </Stack>
          ))}
        </Stack>
      );
    }
    case "Grid":
      return <Grid columns={columnsOf(c["columns"])}>{children().map((x) => child(x.id, x.base, x.key))}</Grid>;
    case "Card":
      return (
        <Card>
          {c["title"] || c["description"] ? (
            <CardHeader>
              {c["title"] ? <CardTitle>{t("title")}</CardTitle> : null}
              {c["description"] ? <CardDescription>{t("description")}</CardDescription> : null}
            </CardHeader>
          ) : null}
          <CardContent>{child(String(c["child"]), base, String(c["child"]))}</CardContent>
        </Card>
      );
    case "Tabs":
      return <Tabs tabs={c["tabs"] as { title: string; child: string }[]}>{(id) => child(id, base, id)}</Tabs>;
    case "Divider":
      return <Divider />;
    case "Text":
      switch (c["variant"]) {
        case "title":
          return <Text as="h2" variant="title" wrap="anywhere">{t("text")}</Text>;
        case "heading":
          return <Text as="h3" variant="heading" wrap="anywhere">{t("text")}</Text>;
        case "muted":
          return <Text as="div" variant="muted" wrap="anywhere">{t("text")}</Text>;
        default:
          return <Markdown>{t("text")}</Markdown>;
      }
    case "Badge":
      return <Badge tone={toneOf(c["tone"])}>{t("text")}</Badge>;
    case "Figure":
      return (
        <Figures single>
          <Figure label={t("label")} value={t("value") || "–"} hint={optional("note")} />
        </Figures>
      );
    case "KeyValue":
      return (
        <PropertyList label="Values">
          {labelled(v("items")).map((x, i) => (
            <Property key={`${i} ${x.label}`} name={x.label}>
              <PropertyValue>{text(x.value) || undefined}</PropertyValue>
            </Property>
          ))}
        </PropertyList>
      );
    case "Table":
      return <Rows columns={c["columns"] as { key: string; label: string }[]} rows={rowsOf(v("rows"))} empty={optional("empty")} />;
    case "List": {
      const all = children();
      return all.length ? <Lines>{all.map((x) => child(x.id, x.base, x.key))}</Lines> : <Text variant="muted">{t("empty") || "Nothing here"}</Text>;
    }
    case "Chart":
      return (
        <Stack gap="xs">
          <Text as="div" variant="caption">{t("label")}</Text>
          <BarChart label={t("label")} labels="all" bars={labelled(v("items")).slice(0, 60).map((x) => ({ label: x.label, value: Math.max(0, Number(x.value) || 0), title: `${x.label}: ${text(x.value)}` }))} />
        </Stack>
      );
    case "Progress": {
      const max = Number(c["max"] === undefined ? 100 : v("max")) || 100;
      const now = Number(v("value")) || 0;
      return <Meter label={t("label")} part={now / max} value={c["max"] === undefined ? `${Math.round(now)}%` : `${text(now)} of ${text(max)}`} />;
    }
    case "Alert":
      return <Alert tone={toneOf(c["tone"])} title={optional("title")} icon>{t("text")}</Alert>;
    case "Link":
      return (
        <Stack direction="row">
          <Button variant="link" size="sm" title={t("address")} onClick={() => openPage(t("address"))}>
            {t("text")} <ExternalLink />
          </Button>
        </Stack>
      );
    case "TextField": {
      const [where, now] = [place(), get(data, place())];
      const more = { value: now === undefined || now === null ? "" : String(now), "aria-label": t("label"), onChange: (e: { target: { value: string } }) => control.enter(where, e.target.value) };
      return (
        <Field label={t("label")} hint={optional("hint")}>
          {Number(c["rows"] ?? 1) > 1 ? <Textarea rows={Math.min(20, Number(c["rows"]))} {...more} /> : <Input {...more} />}
        </Field>
      );
    }
    case "NumberField": {
      const where = place();
      const now = get(data, where);
      return (
        <Field label={t("label")} hint={optional("hint")}>
          <Input type="number" aria-label={t("label")} min={c["min"] as number} max={c["max"] as number} step="any" value={typeof now === "number" || typeof now === "string" ? now : ""} onChange={(e) => control.enter(where, e.target.value === "" ? null : Number(e.target.value))} />
        </Field>
      );
    }
    case "DateField": {
      const where = place();
      const now = get(data, where);
      const time = v("time") === true;
      return (
        <Field label={t("label")} hint={optional("hint")}>
          <Input type={time ? "datetime-local" : "date"} aria-label={t("label")} value={typeof now === "string" ? now.slice(0, time ? 16 : 10) : ""} onChange={(e) => control.enter(where, e.target.value || null)} />
        </Field>
      );
    }
    case "CheckBox": {
      const where = place();
      const box = `box ${where}`;
      const busy = isBusy(control.stateOf(box));
      const done = get(data, where) === true;
      return (
        <CheckRows label={t("label")}>
          <CheckRow whole label={t("label")} done={done} disabled={busy} onDone={(on) => change(around, c, base, box, where, on)}>
            <Text as="span" wrap="anywhere">
              {t("label")}
            </Text>
          </CheckRow>
        </CheckRows>
      );
    }
    case "Choice": {
      const where = place();
      const box = `box ${where}`;
      const options = rowsOf(v("options")).map((o) => ({ value: text(o["value"]), label: text(o["label"]) }));
      const now = get(data, where);
      const busy = isBusy(control.stateOf(box));
      const set = (to: unknown) => change(around, c, base, box, where, to);
      if (v("multiple") === true) {
        const all = Array.isArray(now) ? now.map(text) : [];
        return (
          <Field label={t("label")} hint={optional("hint")}>
            <MultiSelect label={t("label")} width="full" options={options} values={all} disabled={busy} onToggle={(x, on) => set(on ? [...all, x] : all.filter((y) => y !== x))}>
              {options.filter((o) => all.includes(o.value)).map((o) => o.label).join(", ") || "Choose"}
            </MultiSelect>
          </Field>
        );
      }
      return (
        <Field label={t("label")} hint={optional("hint")}>
          <Select aria-label={t("label")} options={options} value={text(now)} placeholder="Choose" disabled={busy} searchable={options.length > 10} onValueChange={set} />
        </Field>
      );
    }
    case "Button": {
      const event = contextOf(c["action"], data, base);
      const state = control.stateOf(at);
      return (
        <Stack direction="row">
          <Button variant={(c["variant"] as "primary") ?? "secondary"} loading={isBusy(state)} disabled={!event || v("disabled") === true} onClick={() => event && control.act(at, event)}>
            {t("text")}
          </Button>
        </Stack>
      );
    }
    default:
      return <Text variant="muted">This version of the app cannot show “{c.component}”.</Text>;
  }
}
/** A box or a choice. With an action, it is sent at once, with the new value in what it sends. */
function change({ data, control }: Around, c: Component, base: string, at: string, place: string, to: unknown) {
  if (!c["action"]) return control.enter(place, to);
  const own = pathIn(c["value"]);
  const event = contextOf(c["action"], data, base);
  if (!event) return;
  const context = (c["action"] as { event: { context?: Record<string, unknown> } }).event.context ?? {};
  for (const [k, v] of Object.entries(context)) if (own !== undefined && pathIn(v) !== undefined && placeOf(pathIn(v)!, base) === place) event.context[k] = to;
  control.act(at, event, { place, value: to });
}

function Tabs({ tabs, children }: { tabs: { title: string; child: string }[]; children: (id: string) => ReactNode }) {
  const [at, setAt] = useState(0);
  const now = Math.min(at, tabs.length - 1);
  return (
    <Stack gap="md">
      <Stack direction="row" gap="xs" role="tablist" divider="bottom" wrap>
        {tabs.map((t, i) => (
          <Button key={i} role="tab" aria-selected={i === now} size="compact" variant={i === now ? "tabActive" : "tab"} onClick={() => setAt(i)}>
            {t.title}
          </Button>
        ))}
      </Stack>
      <div role="tabpanel" aria-label={tabs[now]?.title}>
        {tabs[now] ? children(tabs[now].child) : null}
      </div>
    </Stack>
  );
}

const MOST_ROWS = 100;
const Rows = memo(function Rows({ columns, rows, empty }: { columns: { key: string; label: string }[]; rows: Record<string, unknown>[]; empty?: string }) {
  const [most, setMost] = useState(MOST_ROWS);
  const shown = useMemo(() => rows.slice(0, most), [rows, most]);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((c) => (
              <TableHead key={c.key}>{c.label}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((r, i) => (
            <TableRow key={i}>
              {columns.map((c) => (
                <TableCell key={c.key} wrap>
                  {text(r[c.key])}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length ? null : <EmptyState size="sm" title={empty ?? "Nothing here"} />}
      {rows.length > most ? (
        <Button variant="link" onClick={() => setMost(most * 5)}>
          Show more
        </Button>
      ) : null}
    </>
  );
});
