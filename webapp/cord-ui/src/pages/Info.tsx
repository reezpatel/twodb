import { AskDialog, isPicture, useToasts } from "@twodb/app-kit";
import {
  Avatar, Badge, Button, ChoiceChips, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, FileCard, FilePicker, IconButton, Label, MediaWall, OpenRow, OpenRows, Page, Row, Rows, Section, Select, Stack, Switch, Text,
} from "@twodb/blocks";
import { Ellipsis, ImagePlus, LogOut, MessageSquare, Search, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import type { AttachmentRow, ChatInfo, MessageInfo } from "../api/cord.ts";
import { isMedia, useTile } from "../chat/Media.tsx";
import { Viewer } from "../chat/Viewer.tsx";
import { ALWAYS, MUTES } from "../chats/ChatMenu.tsx";
import { ClearDialog } from "../chats/ClearDialog.tsx";
import { GroupDialog, useOpenDirect } from "../chats/NewChat.tsx";
import { describe, isMuted, seenLine, useCord, usePeople, useRun, useShows, useStore } from "../parts/context.tsx";
import { EditLine, useSaved } from "../parts/edit.tsx";
import { AgentBadge, ChatFace, Face } from "../parts/Face.tsx";
import { saveFile, useAvatar } from "../parts/files.ts";
import { Head } from "../parts/Head.tsx";
import { Listing } from "../parts/Listing.tsx";
import { MessageRows } from "../parts/MessageRows.tsx";
import { useGo } from "../parts/nav.ts";
import { usePages } from "../parts/pages.ts";
import { useSavePicture } from "../parts/picture.ts";
import { CallButtons } from "./Lists.tsx";

/** `/chat/:id/info`: what is known about a chat, its files and its settings. */
export function InfoPane({ chat, onCall }: { chat: ChatInfo; onCall: (chat: ChatInfo, video: boolean) => void }) {
  const { store, me } = useCord();
  const { all } = usePeople();
  const run = useRun();
  const go = useGo();
  const calls = useStore((s) => !!s.overview?.calls);
  const [dialog, setDialog] = useState<"clear" | "leave" | "delete" | "add">();
  const { title, other } = describe(chat, me.user, all);
  const group = chat.chat.kind === "group";
  const id = chat.chat.id;
  const mine = chat.mine;
  const seen = seenLine(useStore((s) => (other ? s.presence.get(other.id) : undefined)), useShows());
  const save = (part: Parameters<typeof store.saveMine>[1]) => run(() => store.saveMine(id, part));
  const close = () => setDialog(undefined);
  const leave = () => {
    store.gone(id);
    go.to("/");
  };
  return (
    <>
      <Head title={group ? "About this group" : "About this chat"} onBack={() => go.chat(id)} onClose={() => go.chat(id)} />
      <Page as="div" padding="md">
        {group ? (
          <GroupHead chat={chat} />
        ) : (
          <Stack align="center" gap="sm" padding="md">
            <ChatFace chat={chat} size="xl" online />
            <Text as="h3" variant="title" align="center" wrap="anywhere">{title}</Text>
            <AgentBadge person={other} />
            {other?.about ? <Text align="center" wrap="anywhere">{other.about}</Text> : null}
            {seen ? <Text variant="muted">{seen}</Text> : null}
            {calls && other?.active && other.kind === "person" ? (
              <Stack direction="row" gap="sm" justify="center" wrap>
                <CallButtons chat={chat} onCall={onCall} />
              </Stack>
            ) : null}
          </Stack>
        )}
        {group ? <Members chat={chat} onAdd={() => setDialog("add")} /> : null}
        <Media chat={chat} />
        <Section title="For me">
          <Stack direction="row" gap="sm" wrap>
            <Button variant="secondary" onClick={() => go.to(`/search?chat=${id}`)}>
              <Search /> Search in this chat
            </Button>
          </Stack>
          <Stack direction="row" justify="between" align="center" gap="md">
            <Label htmlFor="mute">Notifications</Label>
            <Select id="mute" span="lg" value={isMuted(chat) ? "muted" : ""} onValueChange={(v) => v !== "muted" && save({ muted_until: MUTES.find(([n]) => n === v)?.[1]() ?? null })} options={[{ value: "", label: "On" }, ...(isMuted(chat) ? [{ value: "muted", label: <MutedUntil until={mine!.muted_until!} /> }] : []), ...MUTES.map(([n]) => ({ value: n, label: `Muted: ${n.toLowerCase()}` }))]} />
          </Stack>
          {group && isMuted(chat) ? <Choice id="mentions" label="Still tell me about mentions" on={mine?.mentions !== false} onChange={(mentions) => save({ mentions })} /> : null}
          <Choice id="pinned" label="Pinned at the top of the list" on={!!mine?.pinned} onChange={(pinned) => save({ pinned })} />
          <Choice id="archived" label="In the archive" on={!!mine?.archived} onChange={(archived) => save({ archived })} />
        </Section>
        <Stack gap="sm" align="start">
          <Button variant="outlineDanger" onClick={() => setDialog("clear")} disabled={!chat.last}>
            Clear for me
          </Button>
          {group ? (
            <Button variant="outlineDanger" onClick={() => setDialog("leave")}>
              <LogOut /> Leave the group
            </Button>
          ) : null}
          {group && chat.members.find((m) => m.user_id === me.user)?.admin ? (
            <Button variant="outlineDanger" onClick={() => setDialog("delete")}>
              <Trash2 /> Delete the group for everybody
            </Button>
          ) : null}
        </Stack>
      </Page>
      {dialog === "clear" ? <ClearDialog chat={id} onClose={close} /> : null}
      {dialog === "add" ? <GroupDialog title="Add members" submit="Add" chat={{ id, members: chat.members.map((m) => m.user_id) }} onClose={close} /> : null}
      {dialog === "leave" ? (
        <AskDialog title={`Leave ${title}?`} submit="Leave" areas={[]} run={() => store.host.call("cord.chat.leave", { chat: id })} leave={leave} onClose={close}>
          The chat disappears for you. To come back, an admin has to add you.{chat.members.length > 1 && chat.members.filter((m) => m.admin).length === 1 && chat.members.some((m) => m.user_id === me.user && m.admin) ? " You are the only admin; somebody else becomes one." : ""}
        </AskDialog>
      ) : null}
      {dialog === "delete" ? (
        <AskDialog title={`Delete ${title}?`} submit="Delete for everybody" areas={[]} run={() => store.host.call("cord.chat.delete", { chat: id })} leave={leave} onClose={close}>
          All messages and files are gone for all {chat.members.length} members. This cannot be undone.
        </AskDialog>
      ) : null}
    </>
  );
}
function MutedUntil({ until }: { until: number }) {
  const show = useShows();
  return <>{until >= ALWAYS ? "Muted" : `Muted until ${show.full(until)}`}</>;
}
export function Choice({ id, label, hint, on, onChange }: { id: string; label: string; hint?: string; on: boolean; onChange: (on: boolean) => void }) {
  // Otherwise a second press before the answer would do the same as the first one.
  const [now, setSaved] = useSaved(on);
  return (
    <Stack direction="row" align="center" justify="between" gap="md">
      <Stack grow>
        <Label htmlFor={id}>{label}</Label>
        {hint ? <Text variant="hint">{hint}</Text> : null}
      </Stack>
      <Switch id={id} checked={now} onCheckedChange={(on) => (setSaved(on), onChange(on))} />
    </Stack>
  );
}

function GroupHead({ chat }: { chat: ChatInfo }) {
  const { host, store, me } = useCord();
  const run = useRun();
  const { toast } = useToasts();
  const c = chat.chat;
  const admin = !!chat.members.find((m) => m.user_id === me.user)?.admin;
  const src = useAvatar(c.picture ? { table: "cord__chat", key: c.id, file: c.picture } : null);
  const save = (part: Partial<typeof c>) => run(() => host.call("cord.chat.save", { chat: { ...store.get().chats.get(c.id)!.chat, ...part } }).then(() => store.afterChange(c.id)));
  const picture = useSavePicture({ table: "cord__chat", key: c.id }, (file) => host.call("cord.chat.save", { chat: { ...store.get().chats.get(c.id)!.chat, picture: file } }), () => store.afterChange(c.id));
  return (
    <Stack align="center" gap="md" padding="md">
      <Avatar name={c.title} src={src} size="xl" shape="square" />
      {admin ? (
        <Stack direction="row" gap="sm" justify="center" wrap>
          <FilePicker onFiles={([f]) => (isPicture({ kind: f!.type }) ? picture.set(f!) : void toast("Choose a picture: PNG, JPEG, GIF or WebP.", { tone: "error" }))}>
            {(open) => (
              <Button size="sm" variant="secondary" loading={picture.busy} onClick={open}>
                <ImagePlus /> {c.picture ? "Other picture" : "Picture"}
              </Button>
            )}
          </FilePicker>
          {c.picture ? <Button size="sm" variant="ghost" onClick={picture.remove}>Without picture</Button> : null}
        </Stack>
      ) : null}
      {admin ? (
        <Stack gap="sm" grow>
          <EditLine label="Name of the group" value={c.title} max={100} required onSave={(title) => save({ title })} />
          <EditLine label="About the group" placeholder="What is it about?" value={c.about} max={2000} lines onSave={(about) => save({ about })} />
          <Choice id="who-writes" label="Only admins write" on={c.who_writes === "admins"} onChange={(on) => save({ who_writes: on ? "admins" : "all" })} />
        </Stack>
      ) : (
        <>
          <Text as="h3" variant="title" align="center" wrap="anywhere">{c.title}</Text>
          {c.about ? <Text align="center" wrap="anywhere">{c.about}</Text> : null}
        </>
      )}
    </Stack>
  );
}

function Members({ chat, onAdd }: { chat: ChatInfo; onAdd: () => void }) {
  const { host, store, me } = useCord();
  const { all, nameOf } = usePeople();
  const run = useRun();
  const go = useGo();
  const openDirect = useOpenDirect();
  const [removing, setRemoving] = useState<string>();
  const id = chat.chat.id;
  const admin = !!chat.members.find((m) => m.user_id === me.user)?.admin;
  const members = chat.members.toSorted((a, b) => Number(b.admin) - Number(a.admin) || nameOf(a.user_id).localeCompare(nameOf(b.user_id)));
  return (
    <Section
      title={chat.members.length === 1 ? "Only you" : `${chat.members.length} members`}
      actions={
        admin ? (
          <Button size="sm" variant="secondary" onClick={onAdd}>
            <UserPlus /> Add
          </Button>
        ) : null
      }
    >
      <OpenRows label="Members">
        {members.map((m) => {
          const self = m.user_id === me.user;
          const name = nameOf(m.user_id);
          return (
            <OpenRow
              key={m.user_id}
              title={self ? "You" : name}
              description={all.get(m.user_id)?.about || undefined}
              media={<Face id={m.user_id} online />}
              onOpen={() => go.to(self ? "/settings" : `/person/${m.user_id}`)}
              actions={
                <>
                  {m.admin ? <Badge size="sm">Admin</Badge> : null}
                  <AgentBadge person={all.get(m.user_id)} />
                  {self ? null : (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton label={`Options for ${name}`}>
                          <Ellipsis />
                        </IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void openDirect(m.user_id)}>
                          <MessageSquare /> Write to them
                        </DropdownMenuItem>
                        {admin ? (
                          <>
                            <DropdownMenuItem onSelect={() => run(() => host.call("cord.chat.set_admin", { chat: id, user: m.user_id, admin: !m.admin }).then(() => store.afterChange(id)))}>{m.admin ? "Not an admin any more" : "Make an admin"}</DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(m.user_id)}>
                              Remove from the group
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </>
              }
            />
          );
        })}
      </OpenRows>
      {removing ? (
        <AskDialog title={`Remove ${nameOf(removing)}?`} submit="Remove" areas={[]} run={() => host.call("cord.chat.remove", { chat: id, user: removing }).then(() => store.afterChange(id))} onClose={() => setRemoving(undefined)}>
          The group disappears for them. What they wrote stays.
        </AskDialog>
      ) : null}
    </Section>
  );
}

type Kind = "pictures" | "files" | "links";
/** Pictures, documents and links of a chat in one place. */
function Media({ chat }: { chat: ChatInfo }) {
  const { host } = useCord();
  const run = useRun();
  const go = useGo();
  const show = useShows();
  const { nameOf } = usePeople();
  const [kind, setKind] = useState<Kind>("pictures");
  const [view, setView] = useState<AttachmentRow>();
  const list = usePages("media", "cord.chat.media", { chat: chat.chat.id, kind });
  const messages: MessageInfo[] = list.data?.pages.flatMap((p) => p.messages) ?? [];
  const all = messages.flatMap((m) => m.attachments.filter((a) => isMedia(a) === (kind === "pictures")).map((a) => ({ a, m: m.message })));
  return (
    <Section title="Pictures, files and links">
      <ChoiceChips<Kind> label="What to show" value={kind} onChange={setKind} options={[{ value: "pictures", label: "Pictures" }, { value: "files", label: "Files" }, { value: "links", label: "Links" }]} />
      <Listing of={list} isEmpty={!messages.length} empty={<EmptyState title={{ pictures: "No pictures yet", files: "No files yet", links: "No links yet" }[kind]} />}>
        {kind === "pictures" ? (
          <Wall key={all.length} all={all.map((x) => x.a)} onOpen={setView} />
        ) : kind === "files" ? (
          <Rows>
            {all.map(({ a, m }) => (
              <Row key={a.id} title={<FileCard name={a.name} kind={a.kind} size={a.size} onOpen={a.arrived ? () => run(() => saveFile(host, a)) : undefined} />} description={`${nameOf(m.sender_id)}, ${show.short(m.sent_at)}`} actions={<Button size="xs" variant="link" onClick={() => go.message(m)}>Show in chat</Button>} />
            ))}
          </Rows>
        ) : (
          <MessageRows label="Links" messages={messages} />
        )}
      </Listing>
      {view ? <Viewer start={view} all={all} onClose={() => setView(undefined)} /> : null}
    </Section>
  );
}
function Wall({ all, onOpen }: { all: AttachmentRow[]; onOpen: (a: AttachmentRow) => void }) {
  // The number is part of the key of this component, so the order of hooks stays.
  const items = all.map((a) => useTile(a, () => onOpen(a))); // eslint-disable-line react-hooks/rules-of-hooks
  return <MediaWall label="Pictures" items={items} />;
}
