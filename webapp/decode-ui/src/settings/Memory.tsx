import { AskDialog, Loaded, messageOf } from "@twodb/app-kit";
import { Button, Card, CardContent, Chip, EmptyState, Field, FormDialog, IconButton, Input, PageHeader, Row, Rows, Stack, Text, Textarea } from "@twodb/blocks";
import { Brain, Pencil, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { MemoryInfo, MemoryOf } from "../api/decode.ts";
import { useAction, useRead } from "../parts/data.ts";
import { useHubOrNever } from "./use.ts";

const ofText = (of: MemoryOf) => (of.level === "global" ? "Everybody" : of.level === "principal" ? of.name.replace(/^folder\//, "Folder ").replace(/^agent\//, "Agent ") : "One session");
const keyOf = (m: Pick<MemoryInfo, "of" | "title">) => JSON.stringify([m.of, m.title]);

export function MemoryPage() {
  const { host, names } = useHubOrNever();
  const all = useRead("memory", "decode.memory.list", { of: [] });
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<MemoryInfo | "new">();
  const [remove, setRemove] = useState<MemoryInfo>();
  return (
    <>
      <PageHeader title="Memory" description="What agents remember. All agents of the workspace read what is for everybody; the rest belongs to a folder name or to an agent of a plugin." actions={<Button size="sm" variant="secondary" onClick={() => setOpen("new")}>New entry</Button>} />
      <Stack gap="md">
        <Input aria-label="Search" placeholder="Search in titles" value={find} onChange={(e) => setFind(e.target.value)} />
        <Loaded of={all}>
          {(list) => {
            const shown = list.filter((m) => `${m.title} ${ofText(m.of)}`.toLowerCase().includes(find.trim().toLowerCase()));
            return shown.length ? (
              <Rows>
                {shown.map((m) => (
                  <Row
                    key={keyOf(m)}
                    title={m.title}
                    badges={<Chip readOnly size="sm">{ofText(m.of)}</Chip>}
                    description={names(m)}
                    actions={
                      <>
                        <IconButton label={`Edit ${m.title}`} onClick={() => setOpen(m)}><Pencil /></IconButton>
                        <IconButton label={`Delete ${m.title}`} variant="danger" onClick={() => setRemove(m)}><Trash2 /></IconButton>
                      </>
                    }
                  />
                ))}
              </Rows>
            ) : (
              <Card><CardContent><EmptyState size="sm" icon={<Brain />} title={find ? "Nothing fits" : "Nothing is remembered yet"} /></CardContent></Card>
            );
          }}
        </Loaded>
      </Stack>
      {open ? <Entry key={open === "new" ? "new" : keyOf(open)} of={open === "new" ? undefined : open} onClose={() => setOpen(undefined)} /> : null}
      {remove ? (
        <AskDialog title={`Delete “${remove.title}”?`} submit="Delete" areas={["memory"]} run={() => host.call("decode.memory.delete", { of: remove.of, title: remove.title })} onClose={() => setRemove(undefined)}>
          No agent remembers it after that.
        </AskDialog>
      ) : null}
    </>
  );
}
function Entry({ of, onClose }: { of?: MemoryInfo; onClose: () => void }) {
  const { host } = useHubOrNever();
  const old = useRead("memory", "decode.memory.read", { of: of?.of ?? { level: "global" }, title: of?.title ?? "" }, !!of);
  const [title, setTitle] = useState(of?.title ?? "");
  const [folder, setFolder] = useState("");
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (old.data !== undefined) setText((t) => t ?? old.data);
  }, [old.data]);
  const whose: MemoryOf = of?.of ?? (folder.trim() ? { level: "principal", name: `folder/${folder.trim()}` } : { level: "global" });
  const save = useAction(() => host.call("decode.memory.save", { of: whose, title: title.trim(), text: text ?? "", was: of?.title ?? null }), ["memory"]);
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title={of ? "Edit entry" : "New entry"} submitLabel="Save" busy={save.isPending} submitDisabled={!title.trim() || !text?.trim()} error={(save.error ?? old.error) && messageOf(save.error ?? old.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      {of ? <Text variant="hint">For: {ofText(of.of)}</Text> : <Field label="Folder" hint="Its name, such as twodb. Empty: for all agents."><Input value={folder} onChange={(e) => setFolder(e.target.value)} /></Field>}
      <Field label="Title" hint="Agents see all titles, and read the rest when they need it.">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!of} />
      </Field>
      <Field label="Text">
        <Textarea rows={12} disabled={!!of && text === undefined} value={text ?? ""} onChange={(e) => setText(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
