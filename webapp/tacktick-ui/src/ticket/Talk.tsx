import { useInfiniteQuery } from "@tanstack/react-query";
import { AskDialog, messageOf, useToasts } from "@twodb/app-kit";
import { Avatar, Badge, Button, Disclosure, Feed, FeedItem, IconButton, Markdown, Section, Stack, Text } from "@twodb/blocks";
import { Bot, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { ActivityRow, CommentRow, TicketDetails } from "../api/tacktick.ts";
import { describe, oldDescription } from "../lib/activity.ts";
import { timeline } from "../lib/talk.ts";
import { useTacktick } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";
import { Writer } from "../parts/Writer.tsx";

const ONCE = 50;

/** Comments and what happened, the newest first. */
export function Talk({ of: d, fixed }: { of: TicketDetails; fixed: boolean }) {
  const { host, me, nameOf } = useTacktick();
  const { toast } = useToasts();
  const ticket = d.info.ticket.id;
  const [all, setAll] = useState(false);
  const [older, setOlder] = useState(false);
  const [remove, setRemove] = useState<CommentRow>();
  const more = useInfiniteQuery({
    queryKey: ["ticket", "history", ticket],
    queryFn: ({ pageParam }) => host.call("tacktick.ticket.history", { ticket, after: pageParam, count: 2 * ONCE }),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.next,
    enabled: older,
  });
  const pages = older ? more.data?.pages : undefined;
  const { entries, cut } = useMemo(() => (pages ? { entries: timeline(pages.flatMap((p) => p.comments), pages.flatMap((p) => p.activity)).entries, cut: false } : timeline(d.comments, d.activity, ONCE)), [pages, d.comments, d.activity]);
  const shown = entries.filter((e) => all || "comment" in e);
  const comment = useAction((text: string) => host.call("tacktick.ticket.comment", { ticket, text }), ["ticket", "tickets"]);
  const send = (text: string) =>
    comment.mutateAsync(text).then(
      () => true,
      (e) => (toast(messageOf(e), { tone: "error" }), false),
    );
  return (
    <Section
      title="Comments"
      actions={
        <Button variant={all ? "selectedHighlight" : "quiet"} size="compact" aria-pressed={all} onClick={() => setAll(!all)}>
          What happened
        </Button>
      }
    >
      {fixed ? null : <Writer id={`comment ${ticket}`} label="Write a comment" placeholder="Write a comment. @ mentions somebody" submit="Comment" onSave={send} />}
      {shown.length ? (
        <Feed label="Comments">{shown.map((e) => ("comment" in e ? <OneComment key={e.comment.id} of={e.comment} mine={!fixed && e.comment.author_id === me.user} onRemove={() => setRemove(e.comment)} /> : <Happened key={e.activity.id} of={e.activity} />))}</Feed>
      ) : (
        <Text variant="hint">No comments yet.</Text>
      )}
      {more.error ? <Text variant="danger" role="alert">{messageOf(more.error)}</Text> : null}
      {cut || more.hasNextPage ? (
        <Stack direction="row">
          <Button variant="quiet" size="compact" loading={older && more.isFetching} onClick={() => (older ? void (more.data ? more.fetchNextPage() : more.refetch()) : setOlder(true))}>
            Show older
          </Button>
        </Stack>
      ) : null}
      {remove ? (
        <AskDialog title="Delete this comment?" submit="Delete" areas={["ticket", "tickets"]} run={() => host.call("tacktick.ticket.delete_comment", { ticket, id: remove.id })} onClose={() => setRemove(undefined)}>
          It is gone for everybody. This cannot be undone. {nameOf(remove.author_id)} wrote it.
        </AskDialog>
      ) : null}
    </Section>
  );
}

const By = () => (
  <Badge size="sm" icon={<Bot />}>
    Automatic
  </Badge>
);

function OneComment({ of: c, mine, onRemove }: { of: CommentRow; mine: boolean; onRemove: () => void }) {
  const { host, nameOf, show, people } = useTacktick();
  const { toast } = useToasts();
  const [edit, setEdit] = useState(false);
  const change = useAction((text: string) => host.call("tacktick.ticket.comment", { ticket: c.ticket_id, id: c.id, text }), ["ticket"]);
  const save = (text: string) =>
    change.mutateAsync(text).then(
      () => (setEdit(false), true),
      (e) => (toast(messageOf(e), { tone: "error" }), false),
    );
  const who = nameOf(c.author_id);
  return (
    <FeedItem
      variant="card"
      media={<Avatar size="sm" name={who} />}
      title={who}
      time={show.full(c.created_at) + (c.edited_at ? ", edited" : "")}
      actions={
        <>
          {c.automatic ? <By /> : null}
          {mine && !edit ? (
            <>
              <IconButton label="Edit the comment" onClick={() => setEdit(true)}>
                <Pencil />
              </IconButton>
              <IconButton label="Delete the comment" variant="danger" onClick={onRemove}>
                <Trash2 />
              </IconButton>
            </>
          ) : null}
        </>
      }
    >
      {edit ? <Writer id={`comment ${c.id}`} label="Comment" start={c.text} submit="Save" autoFocus onSave={save} onCancel={() => setEdit(false)} /> : <Markdown mention={(id) => people.find((p) => p.user === id.toUpperCase())?.name}>{c.text}</Markdown>}
    </FeedItem>
  );
}
function Happened({ of: a }: { of: ActivityRow }) {
  const { nameOf, show } = useTacktick();
  const who = a.user_id ? nameOf(a.user_id) : "TwoDB";
  const before = oldDescription(a);
  return (
    <FeedItem media={<Avatar size="xs" name={who} />} title={`${who} ${describe(a, { person: nameOf, day: show.shortDay })}`} time={show.full(a.at)} actions={a.automatic ? <By /> : null}>
      {before ? (
        <Disclosure label="The description before">
          <Markdown>{before}</Markdown>
        </Disclosure>
      ) : null}
    </FeedItem>
  );
}
