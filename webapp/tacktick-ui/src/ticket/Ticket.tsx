import { codeOf, Loaded } from "@twodb/app-kit";
import { Alert, Avatar, Button, DoneButton, DropZone, EmptyState, IconButton, Page, Stack, Text, Toolbar } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Eye, EyeOff, Maximize2, SearchX, X } from "lucide-react";
import { useEffect } from "react";
import { useNavigate } from "react-router";
import type { BoardSetup, TicketDetails } from "../api/tacktick.ts";
import { boardPath } from "../boards/path.ts";
import { isClosed } from "../lib/words.ts";
import { nameOf, useChange } from "../parts/change.ts";
import { useSetup, useTacktick } from "../parts/context.tsx";
import { useQuickAction, useRead } from "../parts/data.ts";
import { EditTitle } from "../parts/edit.tsx";
import { TicketMenu } from "../parts/TicketMenu.tsx";
import { Description } from "./Description.tsx";
import { Checklist, Files, Links, Relations, SubTickets } from "./Parts.tsx";
import { Properties } from "./Properties.tsx";
import { Talk } from "./Talk.tsx";
import { upload } from "./uploads.ts";

export interface TicketProps {
  /** `TT-42`, or an id. */
  name: string;
  /** Without it, the ticket is a page of its own. */
  onClose?: () => void;
}
export function Ticket({ name, onClose }: TicketProps) {
  const navigate = useNavigate();
  const read = useRead("ticket", "tacktick.ticket.get", { ticket: name });
  const setup = useSetup(read.data?.info.ticket.board_id);
  const now = read.data?.info.name;
  // A ticket is still found by its name on another board. The address then becomes the new one.
  useEffect(() => {
    if (!onClose && now && now !== name) void navigate("/" + now, { replace: true });
  }, [now, name, onClose, navigate]);
  if (codeOf(read.error) === "tacktick.not_found")
    return (
      <EmptyState
        size="fill"
        icon={<SearchX />}
        title={`There is no ticket ${name}`}
        description="It was deleted, or belongs to another workspace."
        action={<Button onClick={onClose ?? (() => void navigate("/today"))}>{onClose ? "Close" : "To the list of today"}</Button>}
      />
    );
  return <Loaded of={read}>{(d) => (setup ? <Details key={d.info.ticket.id} of={d} setup={setup} onClose={onClose} /> : <Stack padding="md"><Text variant="muted">{setup === undefined ? "Loading…" : "Its board cannot be read."}</Text></Stack>)}</Loaded>;
}

function Details({ of: d, setup, onClose }: { of: TicketDetails; setup: BoardSetup; onClose?: () => void }) {
  const { host, me, nameOf: person, show } = useTacktick();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { change, finish } = useChange();
  const t = d.info;
  const row = t.ticket;
  const fixed = setup.board.archived;
  const watching = d.watchers.some((w) => w === me.user);
  const watch = useQuickAction((on: boolean) => host.call("tacktick.ticket.watch", { ticket: row.id, on }), ["ticket"], (_, on) => void on);
  const props = { of: d, setup, fixed };
  const task = setup.board.mode !== "todo";
  return (
    <DropZone onFiles={(files) => (fixed ? undefined : void upload(host, client, row.id, me.user, files))}>
      <Toolbar label={`Ticket ${nameOf(t)}`}>
        <Stack direction="row" align="center" gap="xs" grow>
          <Button variant="quiet" size="compact" width="fit" aria-label={`To the board ${setup.board.name}`} onClick={() => void navigate(boardPath(setup.board))}>
            {onClose ? null : <ArrowLeft />}
            <Text as="span" truncate>{setup.board.name}</Text>
          </Button>
          <Text as="h2" variant="mono">{nameOf(t)}</Text>
        </Stack>
        <IconButton label={watching ? "Stop watching" : "Watch"} size="lg" aria-pressed={watching} active={watching} disabled={watch.busy} onClick={() => watch.run(!watching)}>
          {watching ? <Eye /> : <EyeOff />}
        </IconButton>
        <TicketMenu of={t} setup={setup} onDeleted={onClose ? undefined : () => void navigate(boardPath(setup.board), { replace: true })} />
        {onClose ? (
          <>
            <IconButton label="Open alone" size="lg" onClick={() => void navigate("/" + nameOf(t))}>
              <Maximize2 />
            </IconButton>
            <IconButton label="Close the ticket" size="lg" onClick={onClose}>
              <X />
            </IconButton>
          </>
        ) : null}
      </Toolbar>
      <Page as="div" padding="md" width="narrow">
        <Stack gap="lg">
          {fixed ? <Alert tone="info">The board is archived, so nothing here can be changed.</Alert> : null}
          {row.archived ? (
            <Alert tone="info" action={fixed ? undefined : { label: "Take it out", onClick: () => void change([t], {}, { archived: false }) }}>
              This ticket is in the archive.
            </Alert>
          ) : null}
          <Stack direction="row" gap="sm" align="start">
            <DoneButton name={`${nameOf(t)} ${row.title}`} done={isClosed(t.kind)} onDone={fixed ? undefined : (done) => void finish(t, setup, done)} />
            <Stack grow>
              <EditTitle label="Title" value={row.title} disabled={fixed} onSave={(title) => void change([t], {}, { title })} />
            </Stack>
          </Stack>
          <Properties {...props} />
          <Stack>
            <Description of={t} fixed={fixed} />
            <Checklist {...props} />
            {/* A todo list has none, but a ticket can bring them from another board. */}
            {task || d.subtickets.length ? <SubTickets {...props} /> : null}
            {task || d.links.length ? <Relations {...props} /> : null}
            <Links {...props} />
            <Files {...props} />
            <Talk of={d} fixed={fixed} />
            <Stack direction="row" gap="xs" align="center" wrap>
              <Text variant="hint">
                {person(row.created_by)} created it on {show.full(row.created_at)}.{d.watchers.length ? " Watched by" : ""}
              </Text>
              {d.watchers.map((w) => <Avatar key={w} size="xs" name={person(w)} title={person(w)} />)}
            </Stack>
          </Stack>
        </Stack>
      </Page>
    </DropZone>
  );
}
