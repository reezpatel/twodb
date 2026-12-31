import { useNavigate } from "../parts/router.ts";
import { codeOf } from "@twodb/app-kit";
import { Alert, Avatar, Button, DropZone, EmptyState, Stack, Text } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { SearchX } from "lucide-react";
import { useEffect } from "react";
import type { BoardSetup, TicketDetails } from "../api/tacktick.ts";
import { boardPath } from "../boards/path.ts";
import { useChange } from "../parts/change.ts";
import { useTacktick } from "../parts/context.tsx";
import { EditTitle } from "../parts/edit.tsx";
import { TicketMenu } from "../parts/TicketMenu.tsx";
import { TodoMeter } from "../parts/TodoMeter.tsx";
import { useOpenTicket, useTicketRead } from "./context.tsx";
import { Description } from "./Description.tsx";
import { Checklist, SubTickets } from "./Parts.tsx";
import { Talk } from "./Talk.tsx";
import { upload } from "./uploads.ts";

export interface TicketProps { /** `TT-42`, or an id. */ name: string }
export function Ticket({ name }: TicketProps) {
  const navigate = useNavigate();
  const open = useOpenTicket();
  const read = useTicketRead()!;
  const now = open?.of.info.name;
  useEffect(() => { if (now && now !== name && open?.of.info.ticket.id === name) void navigate("/" + now, { replace: true }); }, [now, name, open?.of.info.ticket.id, navigate]);
  if (codeOf(read.read.error) === "tacktick.not_found") return <EmptyState size="fill" icon={<SearchX />} title={`There is no ticket ${name}`} description="It was deleted, or belongs to another workspace." action={<Button onClick={() => void navigate("/today")}>To the list of today</Button>} />;
  if (!open) return <Stack padding="md">{read.read.error ? <Alert tone="danger">{read.read.error instanceof Error ? read.read.error.message : String(read.read.error)}</Alert> : <Text variant="muted">{read.setup === null ? "Its board cannot be read." : "Loading…"}</Text>}</Stack>;
  return <Details of={open.of} setup={open.setup} />;
}

function Details({ of: d, setup }: { of: TicketDetails; setup: BoardSetup }) {
  const { host, me, nameOf: person, show } = useTacktick();
  const client = useQueryClient();
  const { change } = useChange();
  const navigate = useNavigate();
  const t = d.info;
  const row = t.ticket;
  const fixed = setup.board.archived;
  const task = setup.board.mode !== "todo";
  const props = { of: d, setup, fixed };
  return <Stack as="main" grow fill scroll="y" aria-label="Ticket content and discussion">
    <DropZone onFiles={(files) => fixed ? undefined : void upload(host, client, row.id, me.user, files)}>
      <Stack padding="lg" gap="xl" width="reading">
        {fixed ? <Alert tone="info">The board is archived, so nothing here can be changed.</Alert> : null}
        {row.archived ? <Alert tone="info" action={fixed ? undefined : { label: "Take it out", onClick: () => void change([t], {}, { archived: false }) }}>This ticket is in the archive.</Alert> : null}
        <Stack direction="row" gap="md" align="center">
          {!task ? <TodoMeter of={t} setup={setup} items={d.items} /> : null}
          <EditTitle label="Title" font="heading-6" value={row.title} disabled={fixed} onSave={(title) => void change([t], {}, { title })} />
          <Stack direction="row" gap="xs" align="center" shrink={false}><TicketMenu of={t} setup={setup} onDeleted={() => void navigate(boardPath(setup.board), { replace: true })} /></Stack>
        </Stack>
        <Description of={t} fixed={fixed} />
        <Checklist {...props} />
        {task || d.subtickets.length ? <SubTickets {...props} /> : null}
        <Talk of={d} fixed={fixed} />
        <Stack direction="row" gap="xs" align="center" wrap><Avatar name={person(row.created_by)} size="xs" /><Text variant="hint">{person(row.created_by)} created it on {show.full(row.created_at)}</Text></Stack>
      </Stack>
    </DropZone>
  </Stack>;
}

