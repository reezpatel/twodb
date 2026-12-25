import { messageOf, newId, useAction, useToasts } from "@twodb/app-kit";
import { Button, CheckRow, CheckRows, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Field, FormDialog, Input, OpenRow, OpenRows, Stack, Text } from "@twodb/blocks";
import { NotebookPen, Search, UsersRound } from "lucide-react";
import { useState } from "react";
import type { PersonRow } from "../api/cord.ts";
import { useCord, usePeople } from "../parts/context.tsx";
import { AgentBadge, Face } from "../parts/Face.tsx";
import { useGo } from "../parts/nav.ts";

const fits = (p: PersonRow, text: string) => p.name.toLowerCase().includes(text.trim().toLowerCase());
const MOST = 100;
const NOTES = "Notes to myself";

/** Opens the chat with somebody, and makes it if there is none. */
export function useOpenDirect() {
  const { host, store } = useCord();
  const { toast } = useToasts();
  const go = useGo();
  return async (user: string) => {
    try {
      const c = await host.call("cord.chat.direct", { user });
      store.putChat(c);
      go.chat(c.chat.id);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
  };
}

export function NewChat({ onClose }: { onClose: () => void }) {
  const { host, store, me } = useCord();
  const { others } = usePeople();
  const { toast } = useToasts();
  const go = useGo();
  const openDirect = useOpenDirect();
  const [text, setText] = useState("");
  const [group, setGroup] = useState(false);
  if (group) return <GroupDialog title="New group" submit="Create" onClose={onClose} />;
  const shown = others.filter((p) => fits(p, text));
  const notes = async () => {
    onClose();
    const there = [...store.get().chats.values()].find((c) => c.chat.kind === "group" && c.members.length === 1 && c.chat.title === NOTES);
    if (there) return go.chat(there.chat.id);
    try {
      const c = await host.call("cord.chat.group", { id: newId<"ChatRow">(), title: NOTES, members: [] });
      store.putChat(c);
      go.chat(c.chat.id);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
  };
  const begin = (user: string) => {
    onClose();
    void openDirect(user);
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>New chat</DialogTitle>
          <DialogDescription>With the members of {me.workspace_name}</DialogDescription>
        </DialogHeader>
        <Input type="search" aria-label="Find somebody" placeholder="Name" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && shown[0] && begin(shown[0].id)} autoFocus />
        {text ? null : (
          <Stack direction="row" gap="sm" wrap>
            <Button variant="secondary" onClick={() => setGroup(true)}>
              <UsersRound /> New group
            </Button>
            <Button variant="secondary" onClick={() => void notes()}>
              <NotebookPen /> {NOTES}
            </Button>
          </Stack>
        )}
        <OpenRows label="People">
          {shown.map((p) => (
            <OpenRow key={p.id} title={p.name} description={p.about || undefined} media={<Face id={p.id} online />} actions={<AgentBadge person={p} />} onOpen={() => begin(p.id)} />
          ))}
        </OpenRows>
        {shown.length ? null : <Text variant="muted">{others.length ? "Nobody has this name." : "Nobody else is in this workspace yet. Invite somebody in TwoDB."}</Text>}
      </DialogContent>
    </Dialog>
  );
}

/** Chooses people: for a new group, or for one that exists. */
export function GroupDialog({ title, submit, chat, onClose }: { title: string; submit: string; chat?: { id: string; members: string[] }; onClose: () => void }) {
  const { host, store } = useCord();
  const { others } = usePeople();
  const go = useGo();
  const [id] = useState(() => newId<"ChatRow">());
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const action = useAction(
    async () => {
      if (chat) {
        await host.call("cord.chat.add", { chat: chat.id, users: chosen });
        await store.afterChange(chat.id);
      } else {
        const c = await host.call("cord.chat.group", { id, title: name.trim(), members: chosen });
        store.putChat(c);
      }
    },
    [],
    () => {
      onClose();
      if (!chat) go.chat(id);
    },
  );
  const free = others.filter((p) => !chat?.members.includes(p.id));
  const shown = free.filter((p) => fits(p, text));
  const room = MOST - (chat?.members.length ?? 1);
  return (
    <FormDialog open onOpenChange={onClose} title={title} submitLabel={submit} submitDisabled={chat ? !chosen.length : !name.trim()} busy={action.isPending} error={action.error && messageOf(action.error)} onSubmit={() => action.mutate(undefined)}>
      {chat ? null : (
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
        </Field>
      )}
      <Text variant="hint">Whoever is added sees all earlier messages.</Text>
      {free.length > 6 ? <Input type="search" aria-label="Find somebody" placeholder="Find somebody" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} /> : null}
      <CheckRows label="Members">
        {shown.map((p) => (
          <CheckRow key={p.id} whole label={p.name} done={chosen.includes(p.id)} disabled={!chosen.includes(p.id) && chosen.length >= room} onDone={(on) => setChosen((old) => (on ? [...old, p.id] : old.filter((x) => x !== p.id)))}>
            <Stack direction="row" gap="sm" align="center">
              <Face id={p.id} size="sm" />
              <Text as="span" truncate>{p.name}</Text>
              <AgentBadge person={p} />
            </Stack>
          </CheckRow>
        ))}
      </CheckRows>
      {free.length ? null : <Text variant="muted">Everybody is in the group already.</Text>}
    </FormDialog>
  );
}
