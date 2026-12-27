import { Alert, Button, PageHeader, Stack, Text, Textarea } from "@twodb/blocks";
import { useEffect, useState } from "react";
import type { InstructionRow } from "../api/decode.ts";
import { useDecode } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";
import { setUnsaved } from "../parts/unsaved.ts";
import { messageOf, newId, useHubOrNever } from "./use.ts";

export function InstructionsPage() {
  const { shared, me } = useDecode();
  const { host, names } = useHubOrNever();
  const row = shared!.instruction;
  const saved = row?.text ?? "";
  const [text, setText] = useState<string>();
  const save = useAction(
    (text: string) => host.call("decode.shared.save", { item: { Instruction: { row: { id: row?.id ?? (newId() as InstructionRow["id"]), text, edited_at: 0, edited_by: me!.user } } } }),
    ["shared"],
    () => setText(undefined),
  );
  const changed = text !== undefined && text !== saved;
  useEffect(() => {
    setUnsaved("instructions", changed);
    return () => setUnsaved("instructions", false);
  }, [changed]);
  return (
    <>
      <PageHeader
        title="Instructions"
        description="Every agent gets this at the start of every session, on all machines. What belongs to one project goes into AGENTS.md in its folder."
        actions={
          <Button size="sm" disabled={!changed} loading={save.isPending} onClick={() => save.mutate(text!)}>
            Save
          </Button>
        }
      />
      <Stack gap="sm">
        <Textarea aria-label="Instructions" rows={18} value={text ?? saved} onChange={(e) => setText(e.target.value)} />
        {save.error ? <Alert tone="danger">{messageOf(save.error)}</Alert> : null}
        <Text variant="hint">{row ? names(row) : "Nothing was written yet."}</Text>
      </Stack>
    </>
  );
}
