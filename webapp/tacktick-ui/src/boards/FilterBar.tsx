import { useSettled } from "@twodb/app-kit";
import { Button, Field, IconButton, Input, Label, MultiSelect, Popover, PopoverContent, PopoverTrigger, Select, Stack, Switch, Text, type MultiOption, type SelectOption } from "@twodb/blocks";
import { ListFilter, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { BoardSetup } from "../api/tacktick.ts";
import { DUES, filtersIn, GROUPS, readView, SORTS, writeView, type Many, type View } from "../lib/filter.ts";
import { labelOptions, priorityOptions, sizeOptions, statusOptions, typeOptions, usePeople } from "../parts/show.tsx";

const asOptions = (all: Record<string, string>): SelectOption[] => Object.entries(all).map(([value, label]) => ({ value, label }));
const none: MultiOption = { value: "none", label: "None" };

/** What the address of the page says, and how to change it. */
export function useView(setup?: BoardSetup): [View, (change: Parameters<typeof writeView>[1]) => void] {
  const [query, setQuery] = useSearchParams();
  // The same object as long as nothing changed, as lists are read again with another one.
  const text = query.toString();
  const kept = useRef<{ text: string; setup?: BoardSetup; view: View }>(undefined);
  if (kept.current?.text !== text || kept.current.setup !== setup) {
    const view = readView(query, setup);
    kept.current = { text, setup, view: JSON.stringify(view) === JSON.stringify(kept.current?.view) ? kept.current!.view : view };
  }
  return [kept.current.view, (change) => setQuery((q) => writeView(q, change, setup), { replace: true })];
}

/** Searching, filters, order and groups of a board. `for` says which of them the view has. */
export function FilterBar({ setup, view, onChange, order, groups }: { setup: BoardSetup; view: View; onChange: (change: Partial<View>) => void; order?: boolean; groups?: boolean }) {
  const people = usePeople();
  const [text, setText] = useState(view.text);
  const settled = useSettled(text, 300);
  // Only what was typed here; the address can change by itself.
  const typed = useRef(false);
  useEffect(() => {
    if (typed.current && settled !== view.text) onChange({ text: settled });
    typed.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- after typing
  }, [settled]);
  useEffect(() => void (typed.current || setText(view.text)), [view.text]);
  const task = setup.board.mode !== "todo";
  const many = (name: Many, label: string, options: MultiOption[]) => (
    <Field label={label} layout="property">
      <MultiSelect label={label} width="full" options={options} values={view[name]} onToggle={(v, on) => onChange({ [name]: on ? [...view[name], v] : view[name].filter((x) => x !== v) })}>
        <Text as="span" truncate grow>{view[name].length ? options.filter((o) => view[name].includes(o.value)).map((o) => o.label).join(", ") : "Any"}</Text>
      </MultiSelect>
    </Field>
  );
  const count = filtersIn(view);
  const clear = () => {
    typed.current = false;
    setText("");
    onChange({ text: "", status: [], assignee: [], priority: [], label: [], type: [], size: [], due: "", archived: false });
  };
  return (
    <Stack direction="row" gap="sm" align="center" grow>
      <Input
        type="search"
        aria-label="Search on this board"
        placeholder="Search on this board"
        size="compact"
        startIcon={<Search />}
        value={text}
        onChange={(e) => {
          typed.current = true;
          setText(e.target.value);
        }}
      />
      <Popover>
        <PopoverTrigger asChild>
          <Button variant={count ? "selectedHighlight" : "control"} size="compact" aria-label={count ? `Filter, ${count} set` : "Filter"}>
            <ListFilter /> Filter{count ? ` ${count}` : ""}
          </Button>
        </PopoverTrigger>
        <PopoverContent size="lg" padding="md" align="end" aria-label="Filter">
          <Stack gap="xs">
            {groups ? (
              <Field label="Group by" layout="property">
                <Select value={view.group} onValueChange={(group) => onChange({ group })} options={asOptions(GROUPS).filter((g) => g.value !== "size" || setup.board.sizes)} />
              </Field>
            ) : null}
            {order ? (
              <Field label="Sort by" layout="property">
                <Select value={view.sort} onValueChange={(sort) => onChange({ sort })} options={asOptions(SORTS).filter((s) => s.value !== "size" || setup.board.sizes)} />
              </Field>
            ) : null}
            {task ? many("status", "Status", statusOptions(setup).map((o) => ({ ...o, label: String(o.label) }))) : null}
            {many("assignee", "Assignee", [...people.map((o) => ({ ...o, label: String(o.label) })), none])}
            {many("priority", "Priority", [...priorityOptions.map((o) => ({ ...o, label: String(o.label) })), none])}
            {setup.labels.length ? many("label", "Label", labelOptions(setup)) : null}
            {setup.types.length ? many("type", "Type", typeOptions(setup).map((o) => ({ ...o, label: String(o.label) }))) : null}
            {setup.board.sizes ? many("size", "Size", [...sizeOptions.map((o) => ({ ...o, label: String(o.label) })), none]) : null}
            <Field label="Due" layout="property">
              <Select value={view.due} onValueChange={(due) => onChange({ due })} options={[{ value: "", label: "Any" }, ...asOptions(DUES)]} />
            </Field>
            <Stack direction="row" align="center" justify="between" padding="none">
              <Label htmlFor="filter-closed">Also closed ones</Label>
              <Switch id="filter-closed" size="sm" checked={view.closed} onCheckedChange={(closed) => onChange({ closed })} />
            </Stack>
            <Stack direction="row" align="center" justify="between">
              <Label htmlFor="filter-archived">Only the archive</Label>
              <Switch id="filter-archived" size="sm" checked={view.archived} onCheckedChange={(archived) => onChange({ archived })} />
            </Stack>
          </Stack>
        </PopoverContent>
      </Popover>
      {count ? (
        <IconButton label="Clear the filters" onClick={clear}>
          <X />
        </IconButton>
      ) : null}
    </Stack>
  );
}
