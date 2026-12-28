import { messageOf } from "@twodb/app-kit";
import { Alert, DropdownMenuItem, Fact, Facts, Field, FormDialog, Input, MultiSelect, Select } from "@twodb/blocks";
import { Pencil } from "lucide-react";
import { useState } from "react";
import type { FolderInfo, Scope, Shared } from "../api/decode.ts";
import { hasScopes, keyOf } from "../lib/scopes.ts";
import { useDecode } from "./context.tsx";
import { useAction } from "./data.ts";

export type FolderAsk = "edit" | "configure";

export function FolderMenu({ onAsk }: { onAsk: (ask: FolderAsk) => void }) {
  return (
    <DropdownMenuItem onSelect={() => onAsk("edit")}>
      <Pencil /> Edit
    </DropdownMenuItem>
  );
}
export function FolderDialog({ of, ask, onClose }: { of: FolderInfo; ask: FolderAsk; onClose: () => void }) {
  return ask === "edit" ? <EditFolder of={of} onClose={onClose} /> : <Configure of={of} onClose={onClose} />;
}

/** `memory`: also whose memory it uses. */
export function EditFolder({ of: { folder: f }, memory = false, onClose }: { of: FolderInfo; memory?: boolean; onClose: () => void }) {
  const { host } = useDecode();
  const [title, setTitle] = useState(f.title ?? f.name);
  const [name, setName] = useState(f.name);
  const save = useAction(async () => {
    const wanted = title.trim();
    if (wanted !== (f.title ?? f.name)) await host.hub!.call("decode.folder.set_title", { id: f.id, title: wanted && wanted !== name.trim() ? wanted : null });
    if (name.trim() !== f.name) await host.hub!.call("decode.folder.rename", { id: f.id, name: name.trim() });
  }, ["shared", "memory"]);
  return (
    <FormDialog open onOpenChange={onClose} title="Edit the folder" submitLabel="Save" busy={save.isPending} submitDisabled={!name.trim()} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Display name" hint="Only how Decode shows it. The folder on the disk and the memory of the agents keep their name.">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder={f.name} autoFocus />
      </Field>
      {memory ? (
        <Field label="Name of its memory" hint="Folders with the same name share the memory of their agents. With another name, they use another memory.">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </Field>
      ) : null}
    </FormDialog>
  );
}

interface Item {
  id: string;
  name: string;
  scopes: Scope[] | null;
  enabled: boolean;
  description?: string;
}
/** What of these is chosen for the folder, and how it is saved. */
function useOnly<T extends Item>(all: readonly T[], me: string, toShared: (t: T) => Shared) {
  const has = (t: T) => !!t.scopes?.some((s) => keyOf(s) === me);
  const [chosen, setChosen] = useState(() => all.filter(has).map((t) => t.id));
  const [stuck, setStuck] = useState<string>();
  return {
    all,
    chosen,
    stuck,
    toggle(id: string, on: boolean) {
      const t = all.find((t) => t.id === id);
      // Nothing may be left without a place, and it does not become one for all by itself.
      const only = !on && t?.scopes?.length === 1 && has(t);
      setStuck(only ? `${t.name} counts only here. Choose another place for it in the settings, or delete it there.` : undefined);
      if (!only) setChosen(on ? [...chosen, id] : chosen.filter((c) => c !== id));
    },
    changes: (scope: Scope) =>
      all.filter((t) => t.scopes && has(t) !== chosen.includes(t.id)).map((t) => toShared({ ...t, scopes: has(t) ? t.scopes!.filter((s) => keyOf(s) !== me) : [...t.scopes!, scope] })),
  };
}
function Configure({ of: { folder: f, space: now }, onClose }: { of: FolderInfo; onClose: () => void }) {
  const { host, shared, spaces } = useDecode();
  const [space, setSpace] = useState(now);
  const scope: Scope = { kind: "folder", id: f.id };
  const key = keyOf(scope);
  const skills = useOnly(shared!.skills, key, (row) => ({ Skill: { row } }));
  const servers = useOnly(shared!.mcp_servers, key, (row) => ({ McpServer: { row } }));
  const subagents = useOnly(shared!.subagents, key, (row) => ({ Subagent: { row } }));
  const save = useAction(async () => {
    for (const item of [skills, servers, subagents].flatMap((x) => x.changes(scope))) await host.hub!.call("decode.shared.save", { item });
    if (space !== now) await host.hub!.call("decode.folder.move", { id: f.id, space });
  }, ["shared"]);
  const worker = shared!.workers.find((w) => w.id === f.worker_id);
  return (
    <FormDialog open onOpenChange={onClose} title={`Configure ${f.title ?? f.name}`} submitLabel="Save" busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Facts label="Where it is">
        <Fact name="Machine">{worker?.name ?? "?"}</Fact>
        <Fact name="Path">{f.path}</Fact>
      </Facts>
      <Field label="Space" hint="Its sessions get the skills, MCP servers and sub-agents of this space, and those for everywhere.">
        <Select value={space} onValueChange={(v) => setSpace(v as typeof space)} options={spaces.map((s) => ({ value: s.id, label: s.name }))} />
      </Field>
      {worker && !hasScopes(worker.version) ? <Alert tone="warning" icon>{`The worker on ${worker.name} is too old for these choices and uses everything everywhere. Update it first.`}</Alert> : null}
      <Only what="skills" of={skills} />
      <Only what="MCP servers" of={servers} />
      <Only what="sub-agents" of={subagents} />
    </FormDialog>
  );
}
/** What this folder has besides that of its space. */
function Only({ what, of: { all, chosen, stuck, toggle } }: { what: string; of: Pick<ReturnType<typeof useOnly<Item>>, "all" | "chosen" | "stuck" | "toggle"> }) {
  // Those for everywhere are there anyway.
  const some = all.filter((t) => t.scopes);
  return (
    <Field label={`More ${what} for this folder`} error={stuck} hint={some.length ? undefined : all.length ? `All ${what} of the workspace count everywhere, so also here.` : `The workspace has no ${what} yet.`}>
      <MultiSelect label={`More ${what}`} disabled={!some.length} options={some.map((t) => ({ value: t.id, label: t.name, description: t.enabled ? t.description : "Off" }))} values={chosen} onToggle={toggle} placeholder="None" />
    </Field>
  );
}
