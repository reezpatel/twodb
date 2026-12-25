import { newId, useAction, messageOf } from "@twodb/app-kit";
import { CheckRow, CheckRows, FormDialog, Input, Stack, Text } from "@twodb/blocks";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { MessageInfo } from "../api/cord.ts";
import { describe, mayWrite, useCord, usePeople, useStore } from "../parts/context.tsx";
import { ChatFace, Face } from "../parts/Face.tsx";
import { byTime } from "../chats/order.ts";

const MOST = 10;
/** To chats, and to people with whom there is no chat yet. */
export function ForwardDialog({ messages, onDone, onClose }: { messages: MessageInfo[]; onDone: () => void; onClose: () => void }) {
  const { host, store, me } = useCord();
  const { all, others } = usePeople();
  const chats = useStore((s) => s.chats);
  const [text, setText] = useState("");
  const [to, setTo] = useState<string[]>([]);
  const [key] = useState(newId);
  const list = useMemo(() => {
    const known = [...chats.values()].filter((c) => !mayWrite(c, me.user, all)).sort(byTime).map((c) => ({ id: "chat " + c.chat.id, name: describe(c, me.user, all).title, other: describe(c, me.user, all).other?.id, face: <ChatFace chat={c} size="sm" /> }));
    const talked = new Set(known.map((k) => k.other));
    return [...known, ...others.filter((p) => !talked.has(p.id)).map((p) => ({ id: "person " + p.id, name: p.name, other: p.id, face: <Face id={p.id} size="sm" /> }))];
  }, [chats, all, others, me.user]);
  const shown = list.filter((l) => l.name.toLowerCase().includes(text.trim().toLowerCase()));
  const action = useAction(
    async () => {
      const ids: string[] = [];
      for (const t of to) {
        const [kind, id] = t.split(" ") as [string, string];
        if (kind === "chat") ids.push(id);
        else {
          const c = await host.call("cord.chat.direct", { user: id });
          store.putChat(c);
          ids.push(c.chat.id);
        }
      }
      await host.call("cord.message.forward", { key, messages: messages.map((m) => m.message.id), to: ids });
      await Promise.all(ids.map((id) => store.afterChange(id)));
    },
    [],
    "Forwarded",
  );
  return (
    <FormDialog open onOpenChange={onClose} title={messages.length === 1 ? "Forward the message" : `Forward ${messages.length} messages`} description={`To up to ${MOST} chats`} submitLabel="Forward" submitDisabled={!to.length} busy={action.isPending} error={action.error && messageOf(action.error)} onSubmit={() => action.mutate(undefined, { onSuccess: () => (onDone(), onClose()) })}>
      <Input type="search" aria-label="Search chats and people" placeholder="Search" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} />
      <CheckRows label="Chats">
        {shown.map((l) => (
          <CheckRow key={l.id} whole label={l.name} done={to.includes(l.id)} disabled={!to.includes(l.id) && to.length >= MOST} onDone={(on) => setTo((old) => (on ? [...old, l.id] : old.filter((x) => x !== l.id)))}>
            <Stack direction="row" gap="sm" align="center">
              {l.face}
              <Text as="span" truncate>{l.name}</Text>
            </Stack>
          </CheckRow>
        ))}
      </CheckRows>
      {shown.length ? null : <Text variant="muted">Nothing found</Text>}
    </FormDialog>
  );
}
