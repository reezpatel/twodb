import { codeOf, messageOf } from "@twodb/app-kit";
import { Alert, Stack, Text, Textarea } from "@twodb/blocks";
import { useEffect, useRef, useState } from "react";
import type { PanelProps } from "./Panel.tsx";
import { useAsk } from "../parts/context.tsx";
import { setUnsaved } from "../parts/unsaved.ts";

/** Private notes, saved while typing. If somebody else changed them, the own text stays and can be saved over it. */
export function NotesPanel({ worker, session }: PanelProps) {
  const id = session.id;
  const notes = useAsk(worker, "worker.session.notes", { session: id }, { every: 15_000 });
  const [text, setText] = useState<string>();
  const [state, setState] = useState<"saved" | "saving" | "changed" | string>("saved");
  const version = useRef(0);
  if (notes.data && text === undefined) version.current = notes.data.version;
  const save = async (t: string, over = false) => {
    setState("saving");
    try {
      if (over) version.current = (await worker.call("worker.session.notes", { session: id })).version;
      const n = await worker.call("worker.session.write_notes", { session: id, text: t, version: version.current });
      version.current = n.version;
      setState("saved");
    } catch (e) {
      setState(codeOf(e) === "worker.notes_changed" ? "changed" : messageOf(e));
    }
  };
  const now = useRef(save);
  now.current = save;
  useEffect(() => {
    if (text === undefined || state === "changed") return;
    setUnsaved(id, true);
    const t = setTimeout(() => void now.current(text), 600);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (state === "saved") setUnsaved(id, false);
  }, [state, id]);
  // Leaving the panel saves at once.
  const last = useRef<string>(undefined);
  last.current = state === "saved" ? undefined : text;
  useEffect(() => () => void (last.current !== undefined && now.current(last.current)), []);
  return (
    <Stack fill grow padding="md" gap="sm">
      <Text as="h2" variant="heading">Notes</Text>
      <Text variant="hint">Only for you. The agent never gets them.</Text>
      {state === "changed" ? (
        <Alert tone="warning" action={{ label: "Save mine", onClick: () => void save(text!, true) }}>
          These notes were changed on another device.
        </Alert>
      ) : state !== "saved" && state !== "saving" ? (
        <Alert tone="danger" action={{ label: "Try again", onClick: () => void save(text!) }}>
          {state}
        </Alert>
      ) : null}
      <Textarea aria-label="Notes" rows={20} disabled={!notes.data} value={text ?? notes.data?.text ?? ""} onChange={(e) => setText(e.target.value)} placeholder="What you want to remember about this session" />
      <Text variant="caption" role="status">
        {text === undefined ? "" : state === "saved" ? "Saved" : state === "saving" ? "Saving…" : "Not saved"}
      </Text>
    </Stack>
  );
}
