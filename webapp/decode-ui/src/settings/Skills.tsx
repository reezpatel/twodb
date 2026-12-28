import { AskDialog, Loaded, messageOf } from "@twodb/app-kit";
import { Alert, Button, Field, FilePicker, FormDialog, IconButton, Input, Label, Row, Rows, Stack, Switch, Text, Textarea } from "@twodb/blocks";
import { FilePlus, Files, Pencil, Trash2, Upload, WandSparkles } from "lucide-react";
import { useState } from "react";
import type { SkillFileRow, SkillRow } from "../api/decode.ts";
import { useDecode } from "../parts/context.tsx";
import { useAction, useRead } from "../parts/data.ts";
import { OnOff } from "./Subagents.tsx";
import { ScopeFields, type Scopes } from "./Scopes.tsx";
import { goodName, ListPage, toName } from "./parts.tsx";
import { useHubOrNever } from "./use.ts";

/** Other agents know the home folder and what a session gives them, but not whose skill it is. */
const forOthers = (s: Scopes) => !s || s.every((x) => x.kind === "space");

export function SkillsPage() {
  const { shared, me } = useDecode();
  const [files, setFiles] = useState<string>();
  const open = shared!.skills.find((s) => s.id === files);
  return (
    <>
      <ListPage<SkillRow>
        title="Skills"
        one="skill"
        about="An agent in the right place sees the name and the description, and loads the rest when it fits. Written as /name, it is loaded at once."
        icon={<WandSparkles />}
        items={shared!.skills}
        describe={(s) => s.description}
        more={(s, ready) => (
          <Field label="Files" hint={ready ? "They lie beside SKILL.md on every worker." : "Save your changes first."}>
            <Button type="button" variant="secondary" disabled={!ready} onClick={() => setFiles(s.id)}><Files /> Show the files</Button>
          </Field>
        )}
        fresh={{ edited_at: 0, edited_by: me!.user, name: "", description: "", text: "", enabled: true, scopes: null, for_others: false }}
        scoped
        good={(s) => goodName(s.name) && !!s.description.trim()}
        toShared={(row) => ({ Skill: { row } })}
        toId={(s) => ({ Skill: { id: s.id } })}
        size="xl"
        edit={(s, set) => (
          <>
            <Field label="Name" hint="Small letters, digits and -">
              <Input value={s.name} onChange={(e) => set({ name: toName(e.target.value) })} autoFocus />
            </Field>
            <Field label="When to use it" hint="The model decides by this.">
              <Textarea rows={2} value={s.description} onChange={(e) => set({ description: e.target.value })} />
            </Field>
            <Field label="Instructions" hint="What stands in SKILL.md below the name and description.">
              <Textarea rows={14} value={s.text} onChange={(e) => set({ text: e.target.value })} />
            </Field>
            <ScopeFields one="skill" value={s.scopes} set={(scopes) => set({ scopes, for_others: s.for_others && forOthers(scopes) })} />
            {forOthers(s.scopes) ? (
              <Stack direction="row" gap="sm" align="center">
                <Switch id="others" checked={s.for_others} onCheckedChange={(for_others) => set({ for_others })} />
                <Label htmlFor="others">Also for other agents, such as Claude Code</Label>
              </Stack>
            ) : null}
            {s.for_others && forOthers(s.scopes) ? <Text variant="hint">{s.scopes ? "They get it in sessions of Decode in these spaces." : "It is put into their folders in your home folder on every worker, so they also have it in a terminal. A skill with this name that is there already stays."}</Text> : null}
            <OnOff on={s.enabled} set={(enabled) => set({ enabled })} />
          </>
        )}
      />
      {open ? <SkillFiles skill={open} onClose={() => setFiles(undefined)} /> : null}
    </>
  );
}

function SkillFiles({ skill, onClose }: { skill: SkillRow; onClose: () => void }) {
  const { host } = useHubOrNever();
  const files = useRead("shared", "decode.skill.files", { skill: skill.id });
  const [edit, setEdit] = useState<SkillFileRow>();
  const [remove, setRemove] = useState<string>();
  const save = useAction((file: SkillFileRow) => host.call("decode.skill.save_file", { file }), ["shared"], () => setEdit(undefined));
  const add = async (chosen: File[]) => {
    for (const f of chosen) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const file = { skill_id: skill.id, path: f.name, executable: false };
      let text: string | undefined;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        // Not a text.
      }
      let binary = "";
      if (text === undefined) for (let i = 0; i < bytes.length; i += 30_000) binary += String.fromCharCode(...bytes.subarray(i, i + 30_000));
      await save.mutateAsync({ ...file, base64: text === undefined, data: text ?? btoa(binary) }).catch(() => {});
    }
  };
  if (remove)
    return (
      <AskDialog title={`Delete ${remove}?`} submit="Delete" areas={["shared"]} run={() => host.call("decode.skill.delete_file", { skill: skill.id, path: remove })} onClose={() => setRemove(undefined)}>
        The skill may need this file.
      </AskDialog>
    );
  if (edit)
    return (
      <FormDialog open size="xl" onOpenChange={() => setEdit(undefined)} title={`File of ${skill.name}`} submitLabel="Save" cancelLabel="Back" busy={save.isPending} submitDisabled={!edit.path.trim()} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate({ ...edit, path: edit.path.trim() })}>
        <Field label="Path" hint="Such as scripts/check.py">
          <Input value={edit.path} onChange={(e) => setEdit({ ...edit, path: e.target.value })} autoFocus={!edit.path} />
        </Field>
        {edit.base64 ? <Alert tone="info">This is not a text, so it cannot be changed here.</Alert> : <Field label="Text"><Textarea rows={16} value={edit.data} onChange={(e) => setEdit({ ...edit, data: e.target.value })} /></Field>}
        <Stack direction="row" gap="sm" align="center">
          <Button type="button" size="sm" variant={edit.executable ? "selected" : "outline"} aria-pressed={edit.executable} onClick={() => setEdit({ ...edit, executable: !edit.executable })}>Can be run as a program</Button>
        </Stack>
      </FormDialog>
    );
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title={`Files of ${skill.name}`} description="They lie beside SKILL.md on every worker." submitLabel="" hideSubmit cancelLabel="Close" onSubmit={() => {}} error={save.error && messageOf(save.error)}>
      <Loaded of={files}>
        {(all) =>
          all.length ? (
            <Rows>
              {all.map((f) => (
                <Row
                  key={f.path}
                  title={f.path}
                  actions={
                    <>
                      <IconButton label={`Edit ${f.path}`} type="button" onClick={() => setEdit(f)}><Pencil /></IconButton>
                      <IconButton label={`Delete ${f.path}`} type="button" variant="danger" onClick={() => setRemove(f.path)}><Trash2 /></IconButton>
                    </>
                  }
                />
              ))}
            </Rows>
          ) : (
            <Text variant="muted">Only SKILL.md so far.</Text>
          )
        }
      </Loaded>
      <Stack direction="row" gap="sm">
        <Button type="button" variant="secondary" onClick={() => setEdit({ skill_id: skill.id, path: "", data: "", base64: false, executable: false })}><FilePlus /> New file</Button>
        <FilePicker onFiles={(f) => void add(f)}>{(open) => <Button type="button" variant="secondary" loading={save.isPending} onClick={open}><Upload /> Add files</Button>}</FilePicker>
      </Stack>
    </FormDialog>
  );
}
