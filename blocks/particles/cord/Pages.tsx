import { ImagePlus, Keyboard, Search, Star, StarOff } from "lucide-react";
import { useState } from "react";
import { Alert, Button, EmptyState, Field, IconButton, Input, OpenRow, OpenRows, Page, PaneHead, Section, Select, Stack } from "../../src";
import { ME, people, personOf, root } from "./mock";
import { Choice, Face, Loaded, nameOf, oneLine, whenOf } from "./show";
import { useCord } from "./store";
import type { Chat, Message } from "./types";

/** Messages from different chats; each leads to its place. */
function MessageRows({ label, found, stars }: { label: string; found: { chat: Chat; m: Message }[]; stars?: boolean }) {
  const { toChat, change } = useCord();
  return (
    <OpenRows label={label}>
      {found.map(({ chat, m }) => {
        const mine = m.by === ME;
        return (
          <OpenRow
            key={m.id}
            title={chat.kind === "group" ? `${mine ? "You" : nameOf(m.by)} in ${chat.title}` : mine ? `You to ${chat.title}` : chat.title}
            description={oneLine(m)}
            lines={2}
            media={<Face id={m.by} />}
            time={whenOf(m)}
            actions={stars ? <IconButton label="Take the star away" onClick={() => change(chat.id, m.id, () => ({ starred: false }))}><StarOff /></IconButton> : undefined}
            onOpen={() => toChat(chat.id, `${m.thread ? `/thread/${m.thread}` : ""}?at=${m.id}`)}
          />
        );
      })}
    </OpenRows>
  );
}

export function StarredPage() {
  const { chats, state, go } = useCord();
  const found = state === "empty" ? [] : chats.flatMap((chat) => chat.messages.filter((m) => m.starred && !m.deleted).map((m) => ({ chat, m })));
  return (
    <>
      <PaneHead title="Starred" level={1} onBack={() => go(root)} />
      <Stack grow scroll="y">
        {found.length ? <MessageRows label="Starred messages" found={found} stars /> : <EmptyState size="fill" icon={<Star />} title="Nothing has a star" description="Give one to a message to find it again. Only you see it." />}
      </Stack>
    </>
  );
}

export function SearchPage() {
  const { chats, query, setQuery, go, toChat } = useCord();
  const [text, inside, by] = [query.get("text") ?? "", query.get("in") ?? "", query.get("by") ?? ""];
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (m: Message) => !m.deleted && m.kind !== "notice" && (!by || m.by === by) && words.every((w) => oneLine(m).toLowerCase().includes(w));
  const found = chats.filter((c) => !inside || c.id === inside).flatMap((chat) => chat.messages.filter(fits).toReversed().map((m) => ({ chat, m })));
  return (
    <>
      <PaneHead title="Search" level={1} onBack={() => (inside ? toChat(inside) : go(root))} />
      <Stack padding="sm" gap="sm" divider="bottom">
        <Input type="search" aria-label="Search messages" placeholder="Words in messages" startIcon={<Search />} value={text} onChange={(e) => setQuery({ text: e.target.value || null })} autoFocus />
        <Stack direction="row" gap="sm">
          <Select aria-label="In which chat" size="compact" searchable value={inside} onValueChange={(v) => setQuery({ in: v || null })} options={[{ value: "", label: "All chats" }, ...chats.map((c) => ({ value: c.id, label: c.title }))]} />
          <Select aria-label="From whom" size="compact" searchable value={by} onValueChange={(v) => setQuery({ by: v || null })} options={[{ value: "", label: "From anybody" }, ...people.map((p) => ({ value: p.id, label: p.id === ME ? `${p.name} (you)` : p.name }))]} />
        </Stack>
      </Stack>
      <Stack grow scroll="y">
        {!words.length && !by ? (
          <EmptyState size="fill" icon={<Search />} title="Search all messages" description="Of all chats you are in, or of one of them." />
        ) : (
          <Loaded what="The messages">
            {found.length ? <MessageRows label="Found" found={found} /> : <EmptyState size="fill" icon={<Search />} title="Nothing found" description="All words have to be in the message." />}
          </Loaded>
        )}
      </Stack>
    </>
  );
}

const ZONES = ["UTC", "Asia/Kolkata", "Europe/Copenhagen", "Europe/Rome", "America/New_York"];
export function SettingsPage() {
  const { state, go, setQuery, toast } = useCord();
  const [about, setAbout] = useState(personOf(ME)?.about ?? "");
  const [on, setOn] = useState({ receipts: true, presence: true, push: true, quiet: true });
  const [preview, setPreview] = useState("all");
  const [zone, setZone] = useState("Europe/Copenhagen");
  const [hours, setHours] = useState({ from: "22:00", to: "07:00" });
  const set = (name: keyof typeof on) => (value: boolean) => setOn((old) => ({ ...old, [name]: value }));
  return (
    <>
      <PaneHead title="Settings" level={1} onBack={() => go(root)} />
      <Page as="div" width="narrow" padding="md">
        <Section level={2} title="You" description="Your name is changed in TwoDB.">
          <Stack direction="row" gap="lg" align="center" wrap>
            <Face id={ME} size="xl" />
            <Button variant="secondary" onClick={() => toast("Pictures cannot be chosen in the particle.", "info")}><ImagePlus /> Picture</Button>
          </Stack>
          <Field label="About you" htmlFor="about" hint="One line that everybody in the workspace sees.">
            <Input id="about" value={about} maxLength={200} placeholder="Such as: on holiday until Monday" onChange={(e) => setAbout(e.target.value)} />
          </Field>
        </Section>
        <Section level={2} title="Privacy">
          <Choice id="receipts" label="Others see what I have read" hint="If this is off, you do not see it of others either." on={on.receipts} onChange={set("receipts")} />
          <Choice id="presence" label="Others see when I am online and typing" hint="If this is off, you do not see it of others either." on={on.presence} onChange={set("presence")} />
        </Section>
        <Section level={2} title="Notifications">
          {state === "push-refused" ? (
            <Alert tone="warning">This browser does not allow notifications of Cord. Change it in the settings of the browser.</Alert>
          ) : (
            <Choice id="push" label="Notifications on this device" hint="Also when Cord is closed." on={on.push} onChange={set("push")} />
          )}
          <Field label="What a notification shows" htmlFor="preview">
            <Select id="preview" value={preview} onValueChange={setPreview} options={[{ value: "all", label: "Who wrote, and the message" }, { value: "name", label: "Only who wrote" }, { value: "nothing", label: "Only that there is something new" }]} />
          </Field>
          <Choice id="quiet" label="Quiet hours" hint="Messages come without a sound then. Calls still ring." on={on.quiet} onChange={set("quiet")} />
          {on.quiet ? (
            <Stack direction="row" gap="md" wrap>
              {(["from", "to"] as const).map((k) => (
                <Field key={k} label={k === "from" ? "From" : "To"} htmlFor={k}>
                  <Input id={k} type="time" span="xs" value={hours[k]} onChange={(e) => setHours((h) => ({ ...h, [k]: e.target.value }))} />
                </Field>
              ))}
            </Stack>
          ) : null}
          <Field label="Time zone" htmlFor="zone" hint="For quiet hours, and for the times on this page.">
            <Select id="zone" searchable value={zone} onValueChange={setZone} options={ZONES.map((z) => ({ value: z, label: z }))} />
          </Field>
        </Section>
        <Section level={2} title="Help">
          <Stack direction="row"><Button variant="secondary" onClick={() => setQuery({ dialog: "keys" })}><Keyboard /> Keys</Button></Stack>
        </Section>
      </Page>
    </>
  );
}

