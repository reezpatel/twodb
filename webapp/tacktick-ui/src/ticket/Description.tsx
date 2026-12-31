import { Alert, SimpleMarkdownEditor } from "@twodb/blocks";
import { useEffect, useRef, useState } from "react";
import type { TicketInfo } from "../api/tacktick.ts";
import { begun, setUnsaved } from "../lib/unsaved.ts";
import { useChange } from "../parts/change.ts";

/** The Markdown description, edited in place. Its draft survives a failed save. */
export function Description({ of: t, fixed }: { of: TicketInfo; fixed: boolean }) {
  const { change } = useChange();
  const now = t.ticket.description;
  const id = `description ${t.ticket.id}`;
  const [draft, setDraft] = useState(() => begun.get(id) || now);
  const [from, setFrom] = useState(now);
  const edited = useRef(begun.has(id));
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!edited.current) { setDraft(now); setFrom(now); }
    setUnsaved(id, edited.current && draft !== from);
    return () => setUnsaved(id, false);
  }, [id, draft, now]);
  const save = async () => {
    if (fixed || !edited.current || draft === from || saving) return;
    setSaving(true);
    const ok = await change([t], draft.trim() ? { description: draft } : { clear: ["description"] });
    setSaving(false);
    if (ok) { edited.current = false; begun.set(id, ""); setFrom(draft); setUnsaved(id, false); }
  };
  return <>
    {now !== from ? <Alert tone="warning">The description changed. Reload the ticket before replacing it.</Alert> : null}
    <SimpleMarkdownEditor
      key={t.ticket.id}
      label="Ticket description"
      value={draft}
      onValueChange={(text) => { edited.current = true; setDraft(text); begun.set(id, text === from ? "" : text); }}
      placeholder="Add the context somebody needs to finish this ticket…"
      readOnly={fixed}
      disabled={saving}
      showStatus={false}
      onBlur={() => void save()}
      onSubmit={() => void save()}
    />
  </>;
}
