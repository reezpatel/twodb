import { Alert, Chip, Field, MultiSelect, Select, type SelectItems, type SelectOption } from "@twodb/blocks";
import { Bot, Boxes, Folder, Workflow } from "lucide-react";
import type { Overview, Scope } from "../api/decode.ts";
import { hasScopes, keyOf, titlesOf, type Titles } from "../lib/scopes.ts";
import { useDecode } from "../parts/context.tsx";

export type Scopes = Scope[] | null;

export function useTitles(): Titles {
  const { shared, spaces } = useDecode();
  return titlesOf(shared!, spaces);
}
/** All that something can be for. `more`: what is chosen already, as it may be gone or belong to somebody else. */
export function optionsOf(shared: Overview, t: Titles, more: readonly Scope[], subagents: boolean): SelectItems {
  const option = (s: Scope): SelectOption => ({ value: keyOf(s), label: t.title(s), text: `${t.title(s)} ${t.about(s) ?? ""}`, description: t.about(s), icon: ICONS[s.kind] });
  const groups: { label: string; kind: Scope["kind"]; all: Scope[] }[] = [
    { label: "Spaces", kind: "space", all: t.spaces.map((s) => ({ kind: "space", id: s.id })) },
    { label: "Your folders", kind: "folder", all: shared.folders.map((f) => ({ kind: "folder", id: f.folder.id })) },
    { label: "Agents", kind: "agent", all: shared.agents.map((a) => ({ kind: "agent", name: a.name })) },
    { label: "Sub-agents", kind: "subagent", all: subagents ? shared.subagents.map((a) => ({ kind: "subagent", id: a.id })) : [] },
  ];
  return groups.flatMap(({ label, kind, all }) => {
    const missing = more.filter((m) => m.kind === kind && !all.some((a) => keyOf(a) === keyOf(m)));
    const options = [...all, ...missing].map(option);
    return options.length ? [{ label, options }] : [];
  });
}
const ICONS = { space: <Boxes />, folder: <Folder />, agent: <Workflow />, subagent: <Bot /> };

/** Where a skill, a server or a sub-agent counts. */
export function ScopeFields({ value, set, one, subagents = true }: { value: Scopes; set: (s: Scopes) => void; one: string; subagents?: boolean }) {
  const { shared } = useDecode();
  const titles = useTitles();
  const options = optionsOf(shared!, titles, value ?? [], subagents);
  const old = value ? shared!.workers.filter((w) => !hasScopes(w.version)).map((w) => w.name) : [];
  return (
    <>
      <Field label="Where it counts" hint={value ? undefined : one === "sub-agent" ? "It can be started in every folder." : `Every agent in every folder gets this ${one}.`}>
        <Select value={value ? "some" : "all"} onValueChange={(v) => set(v === "all" ? null : (value ?? []))} options={[{ value: "all", label: "Everywhere" }, { value: "some", label: "Only in some places" }]} />
      </Field>
      {value ? (
        <Field label="Places" hint={value.length ? "A folder counts on its own machine only, without the folders inside it." : "Choose at least one."}>
          <MultiSelect
            label="Places"
            options={options}
            values={value.map(keyOf)}
            onToggle={(v, on) => {
              const all = [...value.filter((s) => keyOf(s) !== v)];
              const added = on ? titles.scope(v) : undefined;
              set(added ? [...all, added] : all);
            }}
            placeholder="Spaces, folders, agents…"
          />
        </Field>
      ) : null}
      {old.length ? <Alert tone="warning" icon>{`${old.join(", ")}: the worker there is too old for this and would use it everywhere. Update it first.`}</Alert> : null}
    </>
  );
}
/** On the card. */
export function ScopeMark({ value }: { value: Scopes }) {
  const { title } = useTitles();
  const all = value?.map(title) ?? ["Everywhere"];
  return <Chip readOnly size="sm">{all.length > 2 ? `${all[0]} and ${all.length - 1} more` : all.join(", ")}</Chip>;
}
/** Every one that is needed for the agent that starts it, or only these. */
export function Chosen<T extends string>({ label, all, value, set, always }: { label: string; all: readonly { id: T; name: string; scopes: Scopes; enabled: boolean }[]; value: T[] | null; set: (v: T[] | null) => void; always: readonly string[] }) {
  const { title } = useTitles();
  const names = new Set<string>(all.map((x) => x.id));
  const options: SelectOption[] = [
    ...all.map((x) => ({ value: x.id, label: x.name, description: `${x.scopes?.map(title).join(", ") ?? "Everywhere"}${x.enabled ? "" : " · off"}` })),
    ...(value ?? []).filter((id) => !names.has(id)).map((id) => ({ value: id as string, label: "Deleted" })),
  ];
  const also = always.length ? `Always there: ${always.join(", ")}.` : undefined;
  return (
    <>
      <Field label={label} hint={value ? undefined : also}>
        <Select value={value ? "some" : "same"} onValueChange={(v) => set(v === "same" ? null : (value ?? []))} options={[{ value: "same", label: "The same as the agent that starts it" }, { value: "some", label: "Only these" }]} />
      </Field>
      {value ? (
        <Field label={`${label} it has instead`} hint={also ?? (value.length ? undefined : "None")}>
          <MultiSelect label={`${label} it has instead`} options={options} values={value} onToggle={(id, on) => set(on ? [...value, id as T] : value.filter((x) => x !== id))} placeholder="None" />
        </Field>
      ) : null}
    </>
  );
}
