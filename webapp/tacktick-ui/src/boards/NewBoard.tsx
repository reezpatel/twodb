import { useNavigate } from "../parts/router.ts";
import { codeOf, messageOf, type SpaceId } from "@twodb/app-kit";
import { Field, FormDialog, Input, Select } from "@twodb/blocks";
import { useState } from "react";

import { suggestPrefix } from "../lib/words.ts";
import { useTacktick } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";
import { boardPath } from "./path.ts";

export function NewBoard({ onClose }: { onClose: () => void }) {
  const { host, spaces, start } = useTacktick();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [mode, setMode] = useState("task");
  const [typed, setTyped] = useState<string>();
  const [space, setSpace] = useState<string>(spaces[0]!.id);
  const prefix = typed ?? suggestPrefix(name, start.boards.map((b) => b.board.prefix));
  const ok = /^[A-Z0-9]{2,5}$/.test(prefix);
  const create = useAction(() => host.call("tacktick.board.create", { name: name.trim(), mode, prefix }, space as SpaceId), []);
  const taken = codeOf(create.error) === "tacktick.prefix_taken";
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title="New board"
      submitLabel="Create"
      submitDisabled={!name.trim() || !ok}
      busy={create.isPending}
      error={create.error && !taken && messageOf(create.error)}
      onSubmit={() =>
        create.mutate(undefined, {
          onSuccess: (b) => {
            onClose();
            void navigate(boardPath(b.board));
          },
        })
      }
    >
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
      </Field>
      <Field label="Kind" hint={mode === "task" ? "With columns, types, relations and more." : "Only a list."}>
        <Select value={mode} onValueChange={setMode} options={[{ value: "task", label: "Tasks" }, { value: "todo", label: "Todo list" }]} />
      </Field>
      <Field label="Short name" hint={ok ? `Tickets are called ${prefix}-1, ${prefix}-2. It never changes.` : "2 to 5 letters or digits. It never changes."} error={taken ? "Another board of this workspace has it." : undefined}>
        <Input
          span="sm" value={prefix} maxLength={5} autoCapitalize="characters" aria-invalid={taken || undefined}
          onChange={(e) => {
            setTyped(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
            create.reset();
          }}
        />
      </Field>
      {spaces.length > 1 ? (
        <Field label="Space">
          <Select value={space} onValueChange={setSpace} options={spaces.map((s) => ({ value: s.id, label: s.name }))} />
        </Field>
      ) : null}
    </FormDialog>
  );
}
