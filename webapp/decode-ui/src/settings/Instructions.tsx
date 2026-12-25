import { Alert, Button, PageHeader, Stack, Text, Textarea } from "@twodb/blocks";
import { useState } from "react";
import { useDecode } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";
import { messageOf, newId, useHubOrNever } from "./use.ts";
import type { InstructionRow } from "../api/decode.ts";
import { setUnsaved } from "../parts/unsaved.ts";

export function InstructionsPage() {
  const { shared, me } = useDecode();
  const { host, names } = useHubOrNever();
  const row = shared!.instruction;
  const [text, setText] = useState<string>();
  const save = useAction(
    (text: string) => host.call("decode.shared.save", { item: { Instruction: { row: { id: row?.id ?? (newId() as InstructionRow["id"]), text, edited_at: 0, edited_by: me!.user } } } }),
    ["shared"],
    () => (setText(undefined), setUnsaved("instructions", false)),
  );
  return (
    <>
      <PageHeader title="Instructions" description="Every agent gets this at the start of every session, on all machines. What belongs to one project goes into AGENTS.md in its folder." />
      <Stack gap="md">
        <Textarea
          aria-label="Instructions"
          rows={18}
          value={text ?? row?.text ?? ""}
          onChange={(e) => {
            setText(e.target.value);
            setUnsaved("instructions", e.target.value !== (row?.text ?? ""));
          }}
        />
        {save.error ? <Alert tone="danger">{messageOf(save.error)}</Alert> : null}
        <Stack direction="row" gap="sm" align="center">
          <Button disabled={text === undefined || text === (row?.text ?? "")} loading={save.isPending} onClick={() => save.mutate(text!)}>
            Save
          </Button>
          <Text variant="hint">{row ? names(row) : "Nothing was written yet."}</Text>
        </Stack>
      </Stack>
    </>
  );
}
