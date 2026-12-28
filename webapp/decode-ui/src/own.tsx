import { AskDialog, hooksFor, Loaded, messageOf, newId } from "@twodb/app-kit";
import type { Shared } from "@twodb/app-kit/lib";
import { Alert, Button, Chip, Field, FilePicker, FormDialog, IconButton, Input, Label, Row, Rows, Section, Stack, Switch, Textarea } from "@twodb/blocks";
import { FilePlus2, KeyRound, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { Methods, OwnItem, OwnList, OwnServer, OwnSkill, SharedItem } from "./api/decode.ts";
import { pairsOf, pairsText } from "./lib/pairs.ts";
import { namesIn, Secrets } from "./settings/Secrets.tsx";

const { useHost, useRead, useQuickAction, useAction } = hooksFor<Methods & Shared, string>();

export interface OwnProps {
  /** The id of the plugin whose agent it is. */
  agent: string;
  /** As people know it. */
  name: string;
  spaces: readonly { id: string; name: string }[];
  /** What the host reads again when something changes. */
  area: string;
  show: "skills" | "servers";
  /** Something is written that is not saved, or no more. */
  onUnsaved?: (unsaved: boolean) => void;
}
/** Skills or MCP servers of an agent that belongs to one user, and those that the workspace shares. The same in Decode and in the app of the agent. */
export function Own(props: OwnProps) {
  const list = useRead(props.area, "decode.own.list", { agent: props.agent });
  return <Loaded of={list}>{(all) => <Lists {...props} all={all} />}</Loaded>;
}
type Open = { skill: OwnSkill } | { server: OwnServer };
const missingOf = (s: OwnServer) => namesIn([s.address, ...Object.values(s.headers)]).filter((n) => !s.secrets.includes(n));

function Lists({ agent, name, spaces, area, show, onUnsaved, all }: OwnProps & { all: OwnList }) {
  const host = useHost();
  const [open, setOpen] = useState<Open>();
  const [remove, setRemove] = useState<{ id: OwnSkill["id"]; name: string }>();
  const [secrets, setSecrets] = useState<string>();
  const use = useQuickAction((i: SharedItem) => host.call("decode.own.use_shared", { agent, id: i.id, on: !i.on }), [area]);
  const skills = show === "skills";
  const one = skills ? "skill" : "server";
  const shared = all.shared.filter((s) => s.skill === skills);
  const withSecrets = all.servers.find((s) => s.id === secrets);
  const fresh = (): Open => (skills ? { skill: { id: newId<"Own">(), revision: 0, name: "", description: "", text: "", files: [], enabled: true } } : { server: { id: newId<"Own">(), revision: 0, name: "", address: "", headers: {}, secrets: [], enabled: true } });
  const buttons = (i: OwnSkill | OwnServer, more?: ReactNode) => (
    <>
      {more}
      <IconButton label={`Change ${i.name}`} onClick={() => setOpen("address" in i ? { server: i } : { skill: i })}>
        <Pencil />
      </IconButton>
      <IconButton label={`Delete ${i.name}`} variant="danger" onClick={() => setRemove(i)}>
        <Trash2 />
      </IconButton>
    </>
  );
  const off = <Chip readOnly size="sm">Off</Chip>;
  return (
    <>
      <Section
        level={2}
        title={skills ? "Your skills" : "Your MCP servers"}
        description={skills ? `Only ${name} reads them, when she needs them. Nobody else sees them.` : `Tools from other programs, only for ${name}. Nobody else sees them.`}
        actions={
          <Button size="sm" variant="secondary" onClick={() => setOpen(fresh())}>
            <Plus /> {`New ${one}`}
          </Button>
        }
      >
        {skills && all.skills.length ? (
          <Rows>
            {all.skills.map((s) => (
              <Row key={s.id} title={s.name} description={s.description} badges={s.enabled ? undefined : off} actions={buttons(s)} />
            ))}
          </Rows>
        ) : null}
        {!skills && all.servers.length ? (
          <Rows>
            {all.servers.map((s) => (
              <Row
                key={s.id}
                title={s.name}
                description={s.address}
                badges={!s.enabled ? off : missingOf(s).length ? <Chip readOnly dot size="sm" tone="warning">Secret missing</Chip> : undefined}
                actions={buttons(s, <IconButton label={`Secrets of ${s.name}`} onClick={() => setSecrets(s.id)}><KeyRound /></IconButton>)}
              />
            ))}
          </Rows>
        ) : null}
      </Section>
      {shared.length ? (
        <Section level={2} title={skills ? "Shared skills" : "Shared MCP servers"} description={`${name} gets those of the workspace too, from all spaces. They are changed in the settings of Decode. If you switch one off, this is only for you.`}>
          <Rows>
            {shared.map((s) => (
              <Row
                key={s.id}
                title={s.name}
                description={s.about}
                badges={<Chip readOnly size="sm">{s.spaces.length ? s.spaces.map((id) => spaces.find((x) => x.id === id)?.name ?? "Another space").join(", ") : "Everywhere"}</Chip>}
                actions={<Switch aria-label={`${name} uses ${s.name}`} checked={s.on} disabled={use.busy} onCheckedChange={() => use.run(s)} />}
              />
            ))}
          </Rows>
        </Section>
      ) : null}
      {open ? <Editor key={"skill" in open ? open.skill.id : open.server.id} start={open} agent={agent} area={area} onUnsaved={onUnsaved} onClose={() => setOpen(undefined)} /> : null}
      {remove ? (
        <AskDialog title={`Delete ${remove.name}?`} submit="Delete" areas={[area]} run={() => host.call("decode.own.delete", { id: remove.id })} done="Deleted" onClose={() => setRemove(undefined)}>
          This cannot be undone.
        </AskDialog>
      ) : null}
      {withSecrets ? <Secrets server={withSecrets} missing={missingOf(withSecrets)} area={area} about={`Only ${name} uses them.`} save={(name, value) => host.call("decode.own.set_secret", { server: withSecrets.id, name, value })} onClose={() => setSecrets(undefined)} /> : null}
    </>
  );
}

function Editor({ start, agent, area, onUnsaved, onClose }: { start: Open; agent: string; area: string; onUnsaved?: (unsaved: boolean) => void; onClose: () => void }) {
  const host = useHost();
  const [item, setItem] = useState(start);
  const [headers, setHeaders] = useState("server" in start ? pairsText(start.server.headers, ": ") : "");
  const [sure, setSure] = useState(false);
  const save = useAction((item: OwnItem) => host.call("decode.own.save", { agent, item }), [area], "Saved");
  const differs = item !== start;
  useEffect(() => {
    onUnsaved?.(differs);
    return () => onUnsaved?.(false);
  }, [differs, onUnsaved]);
  const now = "skill" in item ? item.skill : item.server;
  const skill = "skill" in item;
  const set = (change: Partial<OwnSkill & OwnServer>) => {
    setSure(false);
    setItem("skill" in item ? { skill: { ...item.skill, ...change } } : { server: { ...item.server, ...change } });
  };
  const good = now.name.trim() && ("skill" in item ? item.skill.description.trim() : item.server.address.trim());
  return (
    <FormDialog
      open
      size="xl"
      title={now.revision ? `Edit ${"skill" in start ? start.skill.name : start.server.name}` : skill ? "New skill" : "New server"}
      submitLabel="Save"
      submitDisabled={!good}
      busy={save.isPending}
      error={save.error && messageOf(save.error)}
      onOpenChange={() => (differs && !sure ? setSure(true) : onClose())}
      onSubmit={() => save.mutate("skill" in item ? { Skill: item } : { Server: item }, { onSuccess: onClose })}
    >
      <Field label="Name" hint={skill ? "Without spaces, such as travel-booking." : "Small letters, digits and -"}>
        <Input value={now.name} maxLength={60} autoFocus={!now.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      {"skill" in item ? (
        <>
          <Field label="When to use it" hint="The agent always sees this line, and reads the rest only then.">
            <Input value={item.skill.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="Instructions" hint="Markdown.">
            <Textarea rows={14} value={item.skill.text} onChange={(e) => set({ text: e.target.value })} />
          </Field>
          <Texts of={item.skill.files} onChange={(files) => set({ files })} />
        </>
      ) : (
        <>
          <Field label="Address">
            <Input value={item.server.address} placeholder="https://example.com/mcp" onChange={(e) => set({ address: e.target.value })} />
          </Field>
          <Field label="Headers" hint="Name: value, one in each line. ${NAME} stands for a secret, which you can set when this is saved.">
            <Textarea rows={3} value={headers} placeholder="Authorization: Bearer ${TOKEN}" onChange={(e) => (setHeaders(e.target.value), set({ headers: pairsOf(e.target.value, ":") }))} />
          </Field>
        </>
      )}
      <OnOff on={now.enabled} set={(enabled) => set({ enabled })} />
      {sure ? <Alert tone="warning" action={{ label: "Throw away", onClick: onClose }}>Your changes are not saved.</Alert> : null}
    </FormDialog>
  );
}
function OnOff({ on, set }: { on: boolean; set: (on: boolean) => void }) {
  const id = useId();
  return (
    <Stack direction="row" gap="sm" align="center">
      <Switch id={id} checked={on} onCheckedChange={set} />
      <Label htmlFor={id}>On</Label>
    </Stack>
  );
}
/** Further texts of a skill, such as examples. */
function Texts({ of: files, onChange }: { of: OwnSkill["files"]; onChange: (files: OwnSkill["files"]) => void }) {
  const [problem, setProblem] = useState<string>();
  const change = (n: number, more: Partial<OwnSkill["files"][number]>) => onChange(files.map((f, i) => (i === n ? { ...f, ...more } : f)));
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
