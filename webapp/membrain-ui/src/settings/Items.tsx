import { AskDialog, messageOf, newId } from "@twodb/app-kit";
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Alert, Field, FilePicker, IconButton, Input, Row, Rows, Section, Select, Stack, Textarea, type SelectItems } from "@twodb/blocks";
import { FilePlus2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ModelChoice, PromptInfo, Settings, SkillInfo, TemplateInfo } from "../api/membrain.ts";
import { setUnsaved } from "../lib/unsaved.ts";
import { useAction, useHost } from "../parts/data.ts";
import { Toggle } from "./preference.tsx";
import { ToolPicker } from "./ToolPicker.tsx";

type Item = PromptInfo | SkillInfo | TemplateInfo;
interface Kind<T extends Item> {
  title: string;
  one: string;
  about: string;
  fresh: () => T;
  save: (host: ReturnType<typeof useHost>, i: T) => Promise<unknown>;
  remove: (host: ReturnType<typeof useHost>, i: T) => Promise<unknown>;
  sign?: string;
}
/** A list of things that one can add, change and delete. */
function Items<T extends Item>({ of: k, all, form }: { of: Kind<T>; all: T[]; form: (i: T, set: (change: Partial<T>) => void) => ReactNode }) {
  const host = useHost();
  const [open, setOpen] = useState<T>();
  const [asked, setAsked] = useState<T>();
  return (
    <Section
      level={2}
      title={k.title}
      description={k.about}
      actions={
        <Button size="sm" variant="secondary" onClick={() => setOpen(k.fresh())}>
          <Plus /> {`New ${k.one}`}
        </Button>
      }
    >
      {all.length ? (
        <Rows>
          {all.map((i) => (
            <Row
              key={i.id}
              title={`${k.sign ?? ""}${i.name}`}
              badges={"enabled" in i && !i.enabled ? <Badge>Off</Badge> : undefined}
              description={i.description}
              actions={
                <>
                  <IconButton label={`Change ${i.name}`} onClick={() => setOpen(i)}>
                    <Pencil />
                  </IconButton>
                  <IconButton label={`Delete ${i.name}`} variant="danger" onClick={() => setAsked(i)}>
                    <Trash2 />
                  </IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : null}
      {open ? <Editor key={open.id} kind={k} start={open} form={form} onClose={() => setOpen(undefined)} /> : null}
      {asked ? (
        <AskDialog title={`Delete ${asked.name}?`} submit="Delete" areas={["settings"]} run={() => k.remove(host, asked)} done="Deleted" onClose={() => setAsked(undefined)}>
          This cannot be undone.
        </AskDialog>
      ) : null}
    </Section>
  );
}
function Editor<T extends Item>({ kind: k, start, form, onClose }: { kind: Kind<T>; start: T; form: (i: T, set: (change: Partial<T>) => void) => ReactNode; onClose: () => void }) {
  const host = useHost();
  const [item, setItem] = useState(start);
  const [sure, setSure] = useState(false);
  const save = useAction((i: T) => k.save(host, i), ["settings"], "Saved");
  const differs = item !== start;
  const me = useRef({});
  useEffect(() => {
    const it = me.current;
    setUnsaved(it, differs);
    return () => setUnsaved(it, false);
  }, [differs]);
  const leave = () => (differs && !sure ? setSure(true) : onClose());
  return (
    <Dialog open onOpenChange={leave}>
      <DialogContent size="xl" scroll="body">
        <DialogHeader>
          <DialogTitle>{start.revision ? start.name : `New ${k.one}`}</DialogTitle>
          <DialogDescription>{k.about}</DialogDescription>
        </DialogHeader>
        <Stack
          as="form"
          gap="md"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(item, { onSuccess: onClose });
          }}
        >
          {form(item, (change) => (setSure(false), setItem((i) => ({ ...i, ...change }))))}
          {save.error ? <Alert tone="danger">{messageOf(save.error)}</Alert> : null}
          {sure ? <Alert tone="warning" action={{ label: "Throw away", onClick: onClose }}>Your changes are not saved.</Alert> : null}
          <Stack direction="row" gap="sm" justify="end">
            <Button type="button" variant="ghost" onClick={leave}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              Save
            </Button>
          </Stack>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
const Name = ({ hint, value, onChange }: { hint: string; value: string; onChange: (text: string) => void }) => (
  <Field label="Name" hint={hint}>
    <Input value={value} maxLength={60} autoFocus={!value} onChange={(e) => onChange(e.target.value)} />
  </Field>
);
const Line = ({ label, hint, value, max, onChange }: { label: string; hint?: string; value: string; max: number; onChange: (text: string) => void }) => (
  <Field label={label} hint={hint}>
    <Input value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} />
  </Field>
);
const Long = ({ label, hint, value, rows = 10, onChange }: { label: string; hint?: string; value: string; rows?: number; onChange: (text: string) => void }) => (
  <Field label={label} hint={hint}>
    <Textarea rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
  </Field>
);

const PROMPTS: Kind<PromptInfo> = {
  title: "Prompts", one: "prompt", sign: "/", about: "Texts that you send often. Type / in a chat to use one.",
  fresh: () => ({ id: newId<"SavedPrompt">(), revision: 0, name: "", description: "", text: "" }),
  save: (h, prompt) => h.call("membrain.prompt.save", { prompt }),
  remove: (h, { id }) => h.call("membrain.prompt.delete", { id }),
};
export const Prompts = ({ of: s }: { of: Settings }) => (
  <Items
    of={PROMPTS}
    all={s.prompts}
    form={(i, set) => (
      <>
        <Name hint="Without spaces, such as weekly:report." value={i.name} onChange={(name) => set({ name })} />
        <Line label="Description" value={i.description} max={200} onChange={(description) => set({ description })} />
        <Long label="Text" hint="$ARGUMENTS stands for what you write after the name, and $1, $2 for single words of it." value={i.text} onChange={(text) => set({ text })} />
      </>
    )}
  />
);

const SKILLS: Kind<SkillInfo> = {
  title: "Skills", one: "skill", about: "Instructions that Nora and Niris read when they need them.",
  fresh: () => ({ id: newId<"Skill">(), revision: 0, name: "", description: "", text: "", files: [], enabled: true }),
  save: (h, skill) => h.call("membrain.skill.save", { skill }),
  remove: (h, { id }) => h.call("membrain.skill.delete", { id }),
};
export const Skills = ({ of: s }: { of: Settings }) => (
  <Items
    of={SKILLS}
    all={s.skills}
    form={(i, set) => (
      <>
        <Name hint="Without spaces, such as travel-booking." value={i.name} onChange={(name) => set({ name })} />
        <Line label="When to use it" hint="The agents always see this line, and read the rest only then." value={i.description} max={1000} onChange={(description) => set({ description })} />
        <Long label="Instructions" hint="Markdown." rows={14} value={i.text} onChange={(text) => set({ text })} />
        <Files of={i.files} onChange={(files) => set({ files })} />
        <Toggle label="On" on={i.enabled} onChange={(enabled) => set({ enabled })} />
      </>
    )}
  />
);
/** Further texts of a skill, such as examples. */
function Files({ of: files, onChange }: { of: SkillInfo["files"]; onChange: (files: SkillInfo["files"]) => void }) {
  const [problem, setProblem] = useState<string>();
  const change = (n: number, more: Partial<SkillInfo["files"][number]>) => onChange(files.map((f, i) => (i === n ? { ...f, ...more } : f)));
  const add = async (chosen: File[]) => {
    setProblem(undefined);
    const read = await Promise.all(chosen.map(async (f) => ({ path: f.name, text: await f.text(), good: f.size <= 256_000 })));
    // Something that is no text has signs that no text has.
    const good = read.filter((f) => f.good && !f.text.includes("\u0000") && !f.text.includes("\ufffd"));
    if (good.length < read.length) setProblem("Only text files up to 256 KB can be added.");
    onChange([...files.filter((f) => !good.some((g) => g.path === f.path)), ...good.map(({ path, text }) => ({ path, text }))]);
  };
  return (
    <Stack gap="sm">
      {files.map((f, n) => (
        <Stack key={n} gap="xs">
          <Stack direction="row" gap="sm" align="center">
            <Input aria-label={`Path of file ${n + 1}`} placeholder="examples/one.md" value={f.path} onChange={(e) => change(n, { path: e.target.value })} />
            <IconButton label={`Remove ${f.path || `file ${n + 1}`}`} onClick={() => onChange(files.filter((_, i) => i !== n))}>
              <X />
            </IconButton>
          </Stack>
          <Textarea aria-label={`Text of ${f.path || `file ${n + 1}`}`} rows={5} value={f.text} onChange={(e) => change(n, { text: e.target.value })} />
        </Stack>
      ))}
      {problem ? <Alert tone="danger">{problem}</Alert> : null}
      <Stack direction="row" gap="sm">
        <Button type="button" size="sm" variant="secondary" onClick={() => onChange([...files, { path: "", text: "" }])}>
          <Plus /> New file
        </Button>
        <FilePicker onFiles={(f) => void add(f)}>
          {(open) => (
            <Button type="button" size="sm" variant="secondary" onClick={open}>
              <FilePlus2 /> From this device
            </Button>
          )}
        </FilePicker>
      </Stack>
    </Stack>
  );
}

const TEMPLATES: Kind<TemplateInfo> = {
  title: "Niri templates", one: "template", about: "Recipes that Nora uses for new Niris. Those that work already keep what they began with.",
  fresh: () => ({ id: newId<"Template">(), revision: 0, name: "", description: "", instructions: "", model: "", effort: null, tools: [], commands: true, rounds: null, minutes: null, enabled: true }),
  save: (h, template) => h.call("membrain.template.save", { template }),
  remove: (h, { id }) => h.call("membrain.template.delete", { id }),
};
const number = (text: string) => (text === "" ? null : Math.max(1, Math.round(Number(text))));
export const Templates = ({ of: s }: { of: Settings }) => (
  <Items
    of={TEMPLATES}
    all={s.templates}
    form={(i, set) => (
      <>
        <Name hint="Such as Researcher." value={i.name} onChange={(name) => set({ name })} />
        <Line label="When Nora should use it" value={i.description} max={500} onChange={(description) => set({ description })} />
        <Long label="Instructions" value={i.instructions} onChange={(instructions) => set({ instructions })} />
        <ModelFields models={s.models} model={i.model} effort={i.effort} none="Same as Nora" onChange={set} />
        <Stack direction="row" gap="md" wrap>
          <Stack grow="wide">
            <Field label="Most rounds" hint="How often its model is asked for one task.">
              <Input type="number" min={1} max={100} placeholder="100" value={i.rounds ?? ""} onChange={(e) => set({ rounds: number(e.target.value) })} />
            </Field>
          </Stack>
          <Stack grow="wide">
            <Field label="Most minutes" hint="After that, it stops.">
              <Input type="number" min={1} max={1440} placeholder="No limit" value={i.minutes ?? ""} onChange={(e) => set({ minutes: number(e.target.value) })} />
            </Field>
          </Stack>
        </Stack>
        <Toggle label="May run commands" on={i.commands} onChange={(commands) => set({ commands })} />
        <Toggle label="All tools that Nora has" hint={i.tools.length ? "Only the chosen ones below" : undefined} on={!i.tools.length} onChange={(all) => set({ tools: all ? [] : ["tacktick.*"] })} />
        {i.tools.length ? <ToolPicker list={i.tools} onChange={(tools) => set({ tools })} /> : null}
        <Toggle label="On" on={i.enabled} onChange={(enabled) => set({ enabled })} />
      </>
    )}
  />
);

const EFFORTS = [["off", "Off"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["max", "Most"]] as const;
const SAME = "same";
export function ModelFields({ models, model, effort, none, onChange }: { models: ModelChoice[]; model: string; effort: Settings["preference"]["effort"]; none: string; onChange: (change: { model?: string; effort?: Settings["preference"]["effort"] }) => void }) {
  const groups = new Map<string, ModelChoice[]>();
  for (const m of models) groups.set(m.id.split("/")[0]!, [...(groups.get(m.id.split("/")[0]!) ?? []), m]);
  const options: SelectItems = [{ value: "", label: none }, ...[...groups].map(([label, all]) => ({ label, options: all.map((m) => ({ value: m.id, label: m.name, text: `${m.name} ${m.id}` })) }))];
  // One that is gone is still what was chosen.
  if (model && !models.some((m) => m.id === model)) options.push({ value: model, label: `${model} (not there any more)` });
  const thinks = !model || models.find((m) => m.id === model)?.thinks !== false;
  return (
    <Stack direction="row" gap="md" wrap>
      <Stack grow="wide">
        <Field label="Model">
          <Select aria-label="Model" searchable options={options} value={model} onValueChange={(model) => onChange({ model })} />
        </Field>
      </Stack>
      {thinks ? (
        <Stack grow="wide">
          <Field label="Thinking">
            <Select aria-label="Thinking" options={[{ value: SAME, label: "Usual for the model" }, ...EFFORTS.map(([value, label]) => ({ value, label }))]} value={effort ?? SAME} onValueChange={(e) => onChange({ effort: e === SAME ? null : (e as NonNullable<typeof effort>) })} />
          </Field>
        </Stack>
      ) : null}
    </Stack>
  );
}
