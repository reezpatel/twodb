import { Ellipsis, ImagePlus, LogOut, MessageSquare, Phone, Search, Trash2, UserPlus, Video } from "lucide-react";
import { useState } from "react";
import {
  Avatar, Badge, Button, ChoiceChips, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Field, FileCard, IconButton, Input, Label, MediaWall, OpenRow, OpenRows, Page, PaneHead, Row, Rows, Section, Select, Stack, Text,
} from "../../src";
import { MUTES } from "./ChatMenu";
import { ME, personOf, root } from "./mock";
import { AgentBadge, ChatFace, Choice, Face, nameOf, otherOf } from "./show";
import { useCord } from "./store";
import type { Chat } from "./types";

function CallButtons({ chat }: { chat: string }) {
  const { call } = useCord();
  return (
    <>
      <Button variant="secondary" onClick={() => call(chat, false)}><Phone /> Call</Button>
      <Button variant="secondary" onClick={() => call(chat, true)}><Video /> Video call</Button>
    </>
  );
}

/** What is known about a chat, its files and its settings. */
export function InfoPane({ chat }: { chat: Chat }) {
  const { save, go, toChat, setQuery } = useCord();
  const group = chat.kind === "group";
  const other = otherOf(chat);
  const close = () => toChat(chat.id);
  const ask = (dialog: string) => setQuery({ dialog });
  return (
    <>
      <PaneHead title={group ? "About this group" : "About this chat"} onBack={close} onClose={close} />
      <Page as="div" padding="md">
        {group ? (
          <GroupHead chat={chat} />
        ) : (
          <Stack align="center" gap="sm" padding="md">
            <ChatFace chat={chat} size="xl" online />
            <Text as="h3" variant="title" align="center" wrap="anywhere">{chat.title}</Text>
            <AgentBadge id={other?.id} />
            {other?.about ? <Text align="center">{other.about}</Text> : null}
            {other?.seen ? <Text variant="muted">{other.seen}</Text> : null}
            {other && !other.left && !other.agent ? <Stack direction="row" gap="sm" justify="center" wrap><CallButtons chat={chat.id} /></Stack> : null}
          </Stack>
        )}
        {group ? <Members chat={chat} /> : null}
        <Media chat={chat} />
        <Section title="For me">
          <Stack direction="row" gap="sm" wrap>
            <Button variant="secondary" onClick={() => go(`${root}/search?in=${chat.id}`)}><Search /> Search in this chat</Button>
          </Stack>
          <Stack direction="row" justify="between" align="center" gap="md">
            <Label htmlFor="mute">Notifications</Label>
            <Select
              id="mute"
              span="lg"
              value={chat.muted ? "muted" : ""}
              onValueChange={(v) => v !== "muted" && save(chat.id, { muted: MUTES.find(([n]) => n === v)?.[1] })}
              options={[{ value: "", label: "On" }, ...(chat.muted ? [{ value: "muted", label: chat.muted }] : []), ...MUTES.map(([n]) => ({ value: n, label: `Mute: ${n.toLowerCase()}` }))]}
            />
          </Stack>
          {group && chat.muted ? <Choice id="mentions" label="Still tell me about mentions" on={chat.mentions !== false} onChange={(mentions) => save(chat.id, { mentions })} /> : null}
          <Choice id="pinned" label="Pinned at the top of the list" on={!!chat.pinned} onChange={(pinned) => save(chat.id, { pinned })} />
          <Choice id="archived" label="In the archive" on={!!chat.archived} onChange={(archived) => save(chat.id, { archived })} />
        </Section>
        <Stack gap="sm" align="start">
          <Button variant="outlineDanger" disabled={!chat.messages.length} onClick={() => ask("clear")}>Clear for me</Button>
          {group ? <Button variant="outlineDanger" onClick={() => ask("leave")}><LogOut /> Leave the group</Button> : null}
          {group && chat.admins.includes(ME) ? <Button variant="outlineDanger" onClick={() => ask("delete-group")}><Trash2 /> Delete the group for everybody</Button> : null}
        </Stack>
      </Page>
    </>
  );
}

function GroupHead({ chat }: { chat: Chat }) {
  const { save, toast } = useCord();
  if (!chat.admins.includes(ME))
    return (
      <Stack align="center" gap="md" padding="md">
        <ChatFace chat={chat} size="xl" />
        <Text as="h3" variant="title" align="center" wrap="anywhere">{chat.title}</Text>
        {chat.about ? <Text align="center">{chat.about}</Text> : null}
      </Stack>
    );
  return (
    <Stack gap="md">
      <Stack align="center" gap="md" padding="md">
        <Avatar name={chat.title} size="xl" shape="square" />
        <Button size="sm" variant="secondary" onClick={() => toast("Pictures cannot be chosen in the particle.", "info")}><ImagePlus /> Picture</Button>
      </Stack>
      <Field label="Name of the group" htmlFor="group-name">
        <Input id="group-name" value={chat.title} maxLength={100} onChange={(e) => save(chat.id, { title: e.target.value })} />
      </Field>
      <Field label="About the group" htmlFor="group-about">
        <Input id="group-about" placeholder="What is it about?" value={chat.about ?? ""} onChange={(e) => save(chat.id, { about: e.target.value })} />
      </Field>
      <Choice id="who-writes" label="Only admins write" on={!!chat.onlyAdminsWrite} onChange={(onlyAdminsWrite) => save(chat.id, { onlyAdminsWrite })} />
    </Stack>
  );
}

function Members({ chat }: { chat: Chat }) {
  const { go, setQuery } = useCord();
  const isAdmin = (id: string) => Number(chat.admins.includes(id));
  const members = chat.members.toSorted((a, b) => isAdmin(b) - isAdmin(a) || nameOf(a).localeCompare(nameOf(b)));
  return (
    <Section title={members.length === 1 ? "Only you" : `${members.length} members`} actions={<Button size="sm" variant="secondary" onClick={() => setQuery({ dialog: "add-members" })}><UserPlus /> Add</Button>}>
      <OpenRows label="Members">
        {members.map((id) => (
          <OpenRow
            key={id}
            title={id === ME ? "You" : nameOf(id)}
            description={personOf(id)?.about}
            media={<Face id={id} online />}
            onOpen={() => go(id === ME ? `${root}/settings` : `${root}/person/${id}`)}
            actions={
              <>
                {isAdmin(id) ? <Badge size="sm">Admin</Badge> : null}
                <AgentBadge id={id} />
                {id === ME ? null : <MemberMenu chat={chat} id={id} />}
              </>
            }
          />
        ))}
      </OpenRows>
    </Section>
  );
}
function MemberMenu({ chat, id }: { chat: Chat; id: string }) {
  const { save, setQuery } = useCord();
  const direct = useOpenDirect();
  const admin = chat.admins.includes(id);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><IconButton label={`Options for ${nameOf(id)}`}><Ellipsis /></IconButton></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => direct(id)}><MessageSquare /> Write to them</DropdownMenuItem>
        {chat.admins.includes(ME) ? (
          <>
            <DropdownMenuItem onSelect={() => save(chat.id, { admins: admin ? chat.admins.filter((x) => x !== id) : [...chat.admins, id] })}>{admin ? "Not an admin any more" : "Make an admin"}</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => setQuery({ dialog: "remove-member", person: id })}>Remove from the group</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Kind = "pictures" | "files" | "links";
/** Pictures, documents and links of a chat in one place. */
function Media({ chat }: { chat: Chat }) {
  const { setQuery, toChat, toast } = useCord();
  const [kind, setKind] = useState<Kind>("pictures");
  const all = chat.messages.flatMap((m) => (m.deleted ? [] : (m.files ?? []).map((f) => ({ f, m }))));
  const pictures = all.filter(({ f }) => f.src);
  const files = all.filter(({ f }) => !f.src);
  const links = chat.messages.filter((m) => /https?:/.test(m.text ?? ""));
  const show = (id: string) => toChat(chat.id, `?at=${id}`);
  const found = { pictures, files, links }[kind].length;
  return (
    <Section title="Pictures, files and links">
      <ChoiceChips<Kind> label="What to show" value={kind} onChange={setKind} options={[{ value: "pictures", label: "Pictures" }, { value: "files", label: "Files" }, { value: "links", label: "Links" }]} />
      {!found ? (
        <EmptyState title={{ pictures: "No pictures yet", files: "No files yet", links: "No links yet" }[kind]} />
      ) : kind === "pictures" ? (
        <MediaWall label="Pictures" items={pictures.map(({ f }) => ({ ...f, kind: "picture", onOpen: () => setQuery({ view: f.id }) }))} />
      ) : kind === "files" ? (
        <Rows>
          {files.map(({ f, m }) => (
            <Row key={f.id} title={<FileCard name={f.name} kind={f.kind} size={f.size} onOpen={() => toast("It would be saved.", "info")} />} description={`${nameOf(m.by)}, ${m.day}`} actions={<Button size="xs" variant="link" onClick={() => show(m.id)}>Show in chat</Button>} />
          ))}
        </Rows>
      ) : (
        <OpenRows label="Links">
          {links.map((m) => <OpenRow key={m.id} title={nameOf(m.by)} description={m.text} lines={2} media={<Face id={m.by} />} time={m.day} onOpen={() => show(m.id)} />)}
        </OpenRows>
      )}
    </Section>
  );
}

/** Opens the chat with somebody, and makes it if there is none. */
export function useOpenDirect() {
  const { chats, add, toChat } = useCord();
  return (id: string) => toChat(chats.find((c) => c.kind === "direct" && c.members.includes(id))?.id ?? add({ kind: "direct", title: nameOf(id), members: [ME, id], admins: [], messages: [] }));
}

export function PersonPage({ id }: { id: string }) {
  const { chats, go, toChat } = useCord();
  const direct = useOpenDirect();
  const person = personOf(id);
  const back = () => go(root);
  if (!person)
    return (
      <>
        <PaneHead title="Person" level={1} onBack={back} />
        <EmptyState size="fill" title="Nobody has this address" />
      </>
    );
  const chat = chats.find((c) => c.kind === "direct" && c.members.includes(id));
  const groups = chats.filter((c) => c.kind === "group" && c.members.includes(id));
  return (
    <>
      <PaneHead title={person.name} level={1} onBack={back} onClose={back} />
      <Page as="div" padding="md" width="narrow">
        <Stack align="center" gap="sm" padding="md">
          <Face id={id} size="xl" online />
          <Text as="h2" variant="title" align="center">{person.name}</Text>
          <AgentBadge id={id} />
          {person.about ? <Text align="center">{person.about}</Text> : null}
          <Text variant="muted">{person.left ? "Not in this workspace any more" : person.seen}</Text>
          {id === ME ? (
            <Button variant="secondary" onClick={() => go(`${root}/settings`)}>Change it</Button>
          ) : person.left ? null : (
            <Stack direction="row" gap="sm" justify="center" wrap>
              <Button onClick={() => direct(id)}><MessageSquare /> Message</Button>
              {chat && !person.agent ? <CallButtons chat={chat.id} /> : null}
            </Stack>
          )}
        </Stack>
        {groups.length && id !== ME ? (
          <Section title="Groups with both of you">
            <OpenRows label="Groups">
              {groups.map((c) => <OpenRow key={c.id} title={c.title} description={`${c.members.length} members`} media={<ChatFace chat={c} />} onOpen={() => toChat(c.id)} />)}
            </OpenRows>
          </Section>
        ) : null}
      </Page>
    </>
  );
}

