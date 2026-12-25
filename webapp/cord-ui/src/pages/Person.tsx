import { Button, EmptyState, OpenRow, OpenRows, Page, Section, Stack, Text } from "@twodb/blocks";
import { MessageSquare } from "lucide-react";
import { useNavigate } from "react-router";
import type { ChatInfo } from "../api/cord.ts";
import { useOpenDirect } from "../chats/NewChat.tsx";
import { seenLine, useCord, usePeople, useShows, useStore } from "../parts/context.tsx";
import { AgentBadge, ChatFace, Face } from "../parts/Face.tsx";
import { Head } from "../parts/Head.tsx";
import { useGo } from "../parts/nav.ts";
import { CallButtons } from "./Lists.tsx";

/** `/person/:id` */
export function PersonPage({ id, onCall }: { id: string; onCall: (chat: ChatInfo, video: boolean) => void }) {
  const { me } = useCord();
  const navigate = useNavigate();
  const go = useGo();
  const { all } = usePeople();
  const show = useShows();
  const openDirect = useOpenDirect();
  const presence = useStore((s) => s.presence.get(id));
  const chats = useStore((s) => s.chats);
  const calls = useStore((s) => !!s.overview?.calls);
  const person = all.get(id);
  const back = () => void navigate(-1);
  if (!person)
    return (
      <>
        <Head title="Person" onBack={() => go.to("/")} />
        <EmptyState size="fill" title="Nobody has this address" />
      </>
    );
  const direct = [...chats.values()].find((c) => c.chat.kind === "direct" && (c.chat.one === id || c.chat.two === id));
  const groups = [...chats.values()].filter((c) => c.chat.kind === "group" && c.members.some((m) => m.user_id === id));
  const seen = seenLine(presence, show);
  return (
    <>
      <Head title={person.name} onBack={back} onClose={back} />
      <Page as="div" padding="md" width="narrow">
        <Stack align="center" gap="sm" padding="md">
          <Face id={id} size="xl" online />
          <Text as="h3" variant="title" align="center" wrap="anywhere">{person.name}</Text>
          <AgentBadge person={person} />
          {person.about ? <Text align="center" wrap="anywhere">{person.about}</Text> : null}
          <Text variant="muted">{person.active ? seen : "Not in this workspace any more"}</Text>
          {id === me.user ? (
            <Button variant="secondary" onClick={() => go.to("/settings")}>Change it</Button>
          ) : person.active ? (
            <Stack direction="row" gap="sm" justify="center" wrap>
              <Button onClick={() => void openDirect(id)}>
                <MessageSquare /> Message
              </Button>
              {calls && direct && person.kind === "person" ? <CallButtons chat={direct} onCall={onCall} /> : null}
            </Stack>
          ) : null}
        </Stack>
        {groups.length && id !== me.user ? (
          <Section title="Groups with both of you">
            <OpenRows label="Groups">
              {groups.map((c) => (
                <OpenRow key={c.chat.id} title={c.chat.title} description={`${c.members.length} members`} media={<ChatFace chat={c} />} onOpen={() => go.chat(c.chat.id)} />
              ))}
            </OpenRows>
          </Section>
        ) : null}
      </Page>
    </>
  );
}
