import { NotebookPen, Search, UsersRound } from "lucide-react";
import { useState } from "react";
import { Badge, CheckRow, CheckRows, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Field, FormDialog, Input, Kbd, MediaViewer, OpenRow, OpenRows, Row, Rows, Section, Stack, Text } from "../../src";
import { ConfirmDialog } from "../../elements/confirm-dialog";
import { useOpenDirect } from "./Info";
import { ME, people, personOf, root, WORKSPACE } from "./mock";
import { AgentBadge, ChatFace, Face, mayNotWrite, nameOf, youOr } from "./show";
import { useCord } from "./store";
import type { Chat, Message } from "./types";

const others = people.filter((p) => p.id !== ME && !p.left);
const fits = (name: string, text: string) => name.toLowerCase().includes(text.trim().toLowerCase());

/** The dialog that the address names. */
export function Dialogs({ chat }: { chat?: Chat }) {
  const { dialog, query, setQuery, go, chats, change, save, drop, toast } = useCord();
  const close = () => setQuery({ dialog: null, message: null, person: null, chat: null, select: null });
  const ids = query.get("message")?.split(",") ?? [];
  const about = chats.find((c) => c.id === query.get("chat")) ?? chat;
  const messages = about?.messages.filter((m) => ids.includes(m.id)) ?? [];
  const view = query.get("view");
  if (view) return <Viewer id={view} chat={chat} />;
  if (dialog === "new-chat") return <NewChat onClose={close} />;
  if (dialog === "new-group") return <GroupDialog onClose={close} />;
  if (dialog === "keys") return <Keys onClose={close} />;
  if (!about) return null;
  if (dialog === "add-members") return <GroupDialog chat={about} onClose={close} />;

  const ask = (title: string, confirmLabel: string, description: string, run: () => void) => <ConfirmDialog open onOpenChange={close} title={title} confirmLabel={confirmLabel} description={description} tone="danger" onConfirm={run} />;
  const leave = (said: string) => () => {
    drop(about.id);
    go(root);
    toast(said);
  };
  if (dialog === "clear")
    return ask("Clear this chat?", "Clear for me", "All messages that are there now disappear for you, on all your devices. The others still have them.", () => {
      save(about.id, { messages: [], unread: 0 });
      close();
    });
  if (dialog === "leave") return ask(`Leave ${about.title}?`, "Leave", `The chat disappears for you. To come back, a member has to add you.${about.admins.length === 1 && about.admins[0] === ME ? " You are the only admin; somebody else becomes one." : ""}`, leave("You left the group"));
  if (dialog === "delete-group") return ask(`Delete ${about.title}?`, "Delete for everybody", `All messages and files are gone for all ${about.members.length} members. This cannot be undone.`, leave("The group is deleted"));
  const member = query.get("person");
  if (dialog === "remove-member" && member)
    return ask(`Remove ${nameOf(member)}?`, "Remove", "The group disappears for them. What they wrote stays.", () => {
      save(about.id, { members: about.members.filter((m) => m !== member), admins: about.admins.filter((m) => m !== member) });
      close();
    });
  if (!messages.length) return null;
  if (dialog === "delete-message")
    return ask(messages.length === 1 ? "Delete this message?" : `Delete ${messages.length} messages?`, "Delete for everybody", "The text and the files are gone for everybody. The others still see that there was a message.", () => {
      messages.forEach((m) => change(about.id, m.id, () => ({ deleted: true, pinned: false })));
      close();
    });
  if (dialog === "forward") return <ForwardDialog messages={messages} onClose={close} />;
  if (dialog === "details") return <Details m={messages[0]!} chat={about} onClose={close} />;
  return null;
}

function NewChat({ onClose }: { onClose: () => void }) {
  const { setQuery, toChat } = useCord();
  const direct = useOpenDirect();
  const [text, setText] = useState("");
  const shown = others.filter((p) => fits(p.name, text));
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>New chat</DialogTitle>
          <DialogDescription>With the members of {WORKSPACE}</DialogDescription>
        </DialogHeader>
        <Input type="search" aria-label="Find somebody" placeholder="Name" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && shown[0] && direct(shown[0].id)} />
        <OpenRows label="People">
          {text ? null : (
            <>
              <OpenRow title="New group" media={<UsersRound />} onOpen={() => setQuery({ dialog: "new-group" })} />
              <OpenRow title="Notes to myself" media={<NotebookPen />} onOpen={() => toChat("notes")} />
            </>
          )}
          {shown.map((p) => <OpenRow key={p.id} title={p.name} description={p.about} media={<Face id={p.id} online />} actions={<AgentBadge id={p.id} />} onOpen={() => direct(p.id)} />)}
        </OpenRows>
        {shown.length ? null : <Text variant="muted">Nobody has this name.</Text>}
      </DialogContent>
    </Dialog>
  );
}

/** Chooses people: for a new group, or for one that exists. */
function GroupDialog({ chat, onClose }: { chat?: Chat; onClose: () => void }) {
  const { add, save, toChat } = useCord();
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const free = others.filter((p) => !chat?.members.includes(p.id));
  const submit = () => {
    if (!chat) return toChat(add({ kind: "group", title: name.trim(), members: [ME, ...chosen], admins: [ME], messages: [{ id: "made", by: ME, day: "Today", time: "now", kind: "notice", text: "You made this group" }] }));
    save(chat.id, { members: [...chat.members, ...chosen] });
    onClose();
  };
  return (
    <FormDialog open onOpenChange={onClose} title={chat ? "Add members" : "New group"} submitLabel={chat ? "Add" : "Create"} submitDisabled={chat ? !chosen.length : !name.trim()} onSubmit={submit}>
      {chat ? null : (
        <Field label="Name" htmlFor="new-name">
          <Input id="new-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
        </Field>
      )}
      <Text variant="hint">Whoever is added sees all earlier messages.</Text>
      <CheckRows label="Members">
        {free.map((p) => (
          <CheckRow key={p.id} whole label={p.name} done={chosen.includes(p.id)} onDone={(on) => setChosen((all) => (on ? [...all, p.id] : all.filter((x) => x !== p.id)))}>
            <Stack direction="row" gap="sm" align="center">
              <Face id={p.id} size="sm" />
              <Text as="span" truncate>{p.name}</Text>
              <AgentBadge id={p.id} />
            </Stack>
          </CheckRow>
        ))}
      </CheckRows>
      {free.length ? null : <Text variant="muted">Everybody is in the group already.</Text>}
    </FormDialog>
  );
}

const MOST = 10;
function ForwardDialog({ messages, onClose }: { messages: Message[]; onClose: () => void }) {
  const { chats, send, toast, offline } = useCord();
  const [text, setText] = useState("");
  const [to, setTo] = useState<string[]>([]);
  const shown = chats.filter((c) => !mayNotWrite(c) && fits(c.title, text));
  const submit = () => {
    for (const id of to) for (const { kind, text, files, millis } of messages) send(id, { kind, text, files, millis, forwarded: true }, offline);
    onClose();
    toast("Forwarded");
  };
  return (
    <FormDialog open onOpenChange={onClose} title={messages.length === 1 ? "Forward the message" : `Forward ${messages.length} messages`} description={`To up to ${MOST} chats`} submitLabel="Forward" submitDisabled={!to.length} onSubmit={submit}>
      <Input type="search" aria-label="Search chats" placeholder="Search" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} />
      <CheckRows label="Chats">
        {shown.map((c) => (
          <CheckRow key={c.id} whole label={c.title} done={to.includes(c.id)} disabled={!to.includes(c.id) && to.length >= MOST} onDone={(on) => setTo((all) => (on ? [...all, c.id] : all.filter((x) => x !== c.id)))}>
            <Stack direction="row" gap="sm" align="center">
              <ChatFace chat={c} size="sm" />
              <Text as="span" truncate>{c.title}</Text>
            </Stack>
          </CheckRow>
        ))}
      </CheckRows>
      {shown.length ? null : <Text variant="muted">Nothing found</Text>}
    </FormDialog>
  );
}

/** When it was sent, who has read it, and who gave which reaction. */
function Details({ m, chat, onClose }: { m: Message; chat: Chat; onClose: () => void }) {
  const receivers = chat.members.filter((id) => id !== ME && !personOf(id)?.agent);
  // The first ones are always further, so that all states can be seen.
  const stateOf = (i: number) => (m.state === "sent" ? "Sent" : m.state === "read" && i < 2 ? "Read" : i < 3 ? "Arrived" : "Sent");
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>Details</DialogTitle>
          <DialogDescription>From {m.by === ME ? "you" : nameOf(m.by)}, {m.day}, {m.time}</DialogDescription>
        </DialogHeader>
        <Stack gap="lg">
          {m.by === ME && receivers.length ? (
            <Section title="Who has it">
              <Rows>
                {receivers.map((id, i) => <Row key={id} media={<Face id={id} size="sm" />} title={nameOf(id)} actions={<Badge size="sm" tone={stateOf(i) === "Read" ? "info" : "neutral"}>{stateOf(i)}</Badge>} />)}
              </Rows>
              <Text variant="hint">Whoever has switched this off is never shown as having read it.</Text>
            </Section>
          ) : null}
          {m.reactions?.length ? (
            <Section title="Reactions">
              <Rows>
                {m.reactions.flatMap((r) => r.by.map((id) => <Row key={id + r.emoji} media={<Face id={id} size="sm" />} title={youOr(id)} actions={<Text as="span" variant="title">{r.emoji}</Text>} />))}
              </Rows>
            </Section>
          ) : null}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

const KEYS = [
  ["Everywhere", [["Ctrl K", "Search messages"], ["Alt ↑ ↓", "The chat above or below"], ["Esc", "Close what is beside the chat"]]],
  ["While writing", [["Enter", "Send"], ["Shift Enter", "Begin a line"], ["↑", "Change the last message, if nothing is written"], ["@", "Mention somebody"]]],
  ["In the messages", [["↑ ↓", "From message to message"], ["Enter", "Everything one can do with it"]]],
] as const;
function Keys({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>Keys</DialogTitle>
          <DialogDescription>What the keyboard can do in Cord</DialogDescription>
        </DialogHeader>
        <Stack gap="lg">
          {KEYS.map(([title, keys]) => (
            <Section key={title} title={title}>
              <Rows>{keys.map(([key, what]) => <Row key={what} title={what} actions={<Kbd>{key}</Kbd>} />)}</Rows>
            </Section>
          ))}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

/** Pictures over the whole window, with those before and after. */
function Viewer({ id, chat }: { id: string; chat?: Chat }) {
  const { setQuery, toast } = useCord();
  const all = chat?.messages.flatMap((m) => (m.deleted ? [] : (m.files ?? []).filter((f) => f.src).map((f) => ({ f, m })))) ?? [];
  const i = all.findIndex(({ f }) => f.id === id);
  const now = all[i];
  if (!now) return null;
  const show = (n: number) => () => setQuery({ view: all[n]!.f.id });
  return (
    <MediaViewer
      item={{ ...now.f, kind: "picture" }}
      title={youOr(now.m.by)}
      description={`${now.m.day}, ${now.m.time} · ${now.f.name}`}
      onClose={() => setQuery({ view: null })}
      onSave={() => toast("It would be saved.", "info")}
      onBefore={i > 0 ? show(i - 1) : undefined}
      onAfter={i < all.length - 1 ? show(i + 1) : undefined}
    />
  );
}

