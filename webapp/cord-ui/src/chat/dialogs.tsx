import { AskDialog } from "@twodb/app-kit";
import { Badge, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Row, Rows, Section, Stack, Text } from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import type { ChatInfo, MessageInfo } from "../api/cord.ts";
import { useCord, usePeople, useShows } from "../parts/context.tsx";
import { Face } from "../parts/Face.tsx";

export function DeleteDialog({ messages, onDone, onClose }: { messages: MessageInfo[]; onDone: () => void; onClose: () => void }) {
  const { store } = useCord();
  const one = messages.length === 1;
  return (
    <AskDialog
      title={one ? "Delete this message?" : `Delete ${messages.length} messages?`}
      submit="Delete for everybody"
      areas={[]}
      run={async () => {
        for (const m of messages) if (!m.message.deleted_at) await store.delete(m);
      }}
      onDone={onDone}
      onClose={onClose}
    >
      The text and the files are gone for everybody. The others still see that there was a message.
    </AskDialog>
  );
}

/** When it was sent, who has read it, and who gave which reaction. */
export function DetailsDialog({ info, chat, onClose }: { info: MessageInfo; chat: ChatInfo; onClose: () => void }) {
  const { host, me } = useCord();
  const { all, nameOf } = usePeople();
  const show = useShows();
  const m = info.message;
  const mine = m.sender_id === me.user && m.kind !== "call";
  const receipts = useQuery({ queryKey: ["receipts", m.id, chat.receipts], queryFn: () => host.call("cord.message.receipts", { message: m.id }), enabled: mine });
  const others = chat.members.filter((x) => x.user_id !== me.user && all.get(x.user_id)?.kind !== "agent");
  const state = (user: string) => {
    const r = receipts.data?.find((r) => r.user_id === user);
    return (r?.read ?? 0) >= m.number! ? "Read" : (r?.delivered ?? 0) >= m.number! ? "Arrived" : "Sent";
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>Details</DialogTitle>
          <DialogDescription>
            From {m.sender_id === me.user ? "you" : nameOf(m.sender_id)}, {show.full(m.sent_at)}
            {m.edited_at ? `. Changed ${show.full(m.edited_at)}` : ""}
          </DialogDescription>
        </DialogHeader>
        <Stack>
          {mine && others.length ? (
            <Section title="Who has it">
              {receipts.data ? (
                <Rows>
                  {others.map((o) => (
                    <Row key={o.user_id} media={<Face id={o.user_id} size="sm" />} title={nameOf(o.user_id)} actions={<Badge size="sm" tone={state(o.user_id) === "Read" ? "info" : "neutral"}>{state(o.user_id)}</Badge>} />
                  ))}
                </Rows>
              ) : (
                <Text variant="muted">{receipts.error ? "It could not be loaded." : "Loading…"}</Text>
              )}
              <Text variant="hint">Whoever has switched this off is never shown as having read it.</Text>
            </Section>
          ) : null}
          {info.reactions.length ? (
            <Section title="Reactions">
              <Rows>
                {info.reactions.map((r) => (
                  <Row key={r.user_id + r.emoji} media={<Face id={r.user_id} size="sm" />} title={r.user_id === me.user ? "You" : nameOf(r.user_id)} actions={<Text as="span" variant="title">{r.emoji}</Text>} />
                ))}
              </Rows>
            </Section>
          ) : null}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
