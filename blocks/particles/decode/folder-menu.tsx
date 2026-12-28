import { Pencil } from "lucide-react";
import { useState } from "react";
import { DropdownMenuItem, Fact, Facts, Field, FormDialog, Input, MultiSelect, Select } from "../../src";
import { servers, skills, spaces, subagents, workers } from "./mock";
import { useMockSave } from "./show";
import type { Folder, Shared } from "./types";

export type FolderAsk = "edit" | "configure";

export function FolderMenu({ onDialog }: { onDialog: (dialog: FolderAsk) => void }) {
  return (
    <DropdownMenuItem onSelect={() => onDialog("edit")}>
      <Pencil /> Edit
    </DropdownMenuItem>
  );
}
export function FolderDialog({ of, dialog, onClose }: { of: Folder; dialog: FolderAsk; onClose: () => void }) {
  return dialog === "edit" ? <Edit of={of} onClose={onClose} /> : <Configure of={of} onClose={onClose} />;
}

function Edit({ of: f, onClose }: { of: Folder; onClose: () => void }) {
  const save = useMockSave(onClose);
  return (
    <FormDialog open onOpenChange={onClose} title="Edit the folder" submitLabel="Save" busy={save.busy} onSubmit={save.run}>
      <Field label="Display name" hint="Only how Decode shows it. The folder on the disk and the memory of the agents keep their name.">
        <Input defaultValue={f.name} autoFocus />
      </Field>
    </FormDialog>
  );
}

function Configure({ of: f, onClose }: { of: Folder; onClose: () => void }) {
  const save = useMockSave(onClose);
  return (
    <FormDialog open onOpenChange={onClose} title={`Configure ${f.name}`} submitLabel="Save" busy={save.busy} onSubmit={save.run}>
      <Facts label="Where it is">
        <Fact name="Machine">{workers.find((w) => w.id === f.worker)?.name}</Fact>
        <Fact name="Path">{f.path}</Fact>
      </Facts>
      <Field label="Space" hint="Its sessions get the skills, MCP servers and sub-agents of this space, and those for everywhere.">
        <Select defaultValue={f.space} options={spaces.map((s) => ({ value: s, label: s }))} />
      </Field>
      <Only what="Skills" all={skills} start={f.only?.skills} />
      <Only what="MCP servers" all={servers} start={f.only?.servers} />
      <Only what="Sub-agents" all={subagents} start={f.only?.subagents} />
    </FormDialog>
  );
}
/** What this folder has besides that of its space. */
function Only({ what, all, start = [] }: { what: string; all: Shared[]; start?: string[] }) {
  const [chosen, setChosen] = useState(start);
  return (
    <Field label={`More ${/^[A-Z]{2}/.test(what) ? what : what.toLowerCase()} for this folder`}>
      <MultiSelect label={what} options={all.map((x) => ({ value: x.name, label: x.name, description: x.about }))} values={chosen} onToggle={(name, on) => setChosen(on ? [...chosen, name] : chosen.filter((c) => c !== name))} placeholder="None" />
    </Field>
  );
}
