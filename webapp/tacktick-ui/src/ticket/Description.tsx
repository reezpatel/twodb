import { Alert, Button, Markdown, Section, Text } from "@twodb/blocks";
import { Pencil } from "lucide-react";
import { useState } from "react";
import type { TicketInfo } from "../api/tacktick.ts";
import { begun } from "../lib/unsaved.ts";
import { useChange } from "../parts/change.ts";
import { useTacktick } from "../parts/context.tsx";
import { Writer } from "../parts/Writer.tsx";

export function Description({ of: t, fixed }: { of: TicketInfo; fixed: boolean }) {
  const { people } = useTacktick();
  const { change } = useChange();
  const now = t.ticket.description;
  const id = `description ${t.ticket.id}`;
  /** The text when writing began. */
  const [from, setFrom] = useState<string | undefined>(() => (!fixed && begun.get(id) ? now : undefined));
  const save = async (description: string) => {
    const ok = description === now || (await change([t], description ? { description } : { clear: ["description"] }));
    if (ok) setFrom(undefined);
    return ok;
  };
  if (fixed && !now) return null;
  return (
    <Section
      title="Description"
      actions={
        fixed || from !== undefined ? null : (
          <Button variant="quiet" size="compact" onClick={() => setFrom(now)}>
            <Pencil /> {now ? "Edit" : "Write"}
          </Button>
        )
      }
    >
      {from !== undefined ? (
        <>
          {now !== from ? <Alert tone="warning">Somebody changed it meanwhile. If you save, your text replaces it; the other one is then below “What happened”.</Alert> : null}
          <Writer id={id} label="Description" start={from} submit="Save" autoFocus mayBeEmpty onSave={save} onCancel={() => setFrom(undefined)} />
        </>
      ) : now ? (
        <Markdown mention={(id) => people.find((p) => p.user === id.toUpperCase())?.name}>{now}</Markdown>
      ) : (
        <Text variant="hint">Nothing written yet.</Text>
      )}
    </Section>
  );
}
