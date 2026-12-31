import { useInfiniteQuery } from "@tanstack/react-query";
import { AskDialog, messageOf, useToasts } from "@twodb/app-kit";
import { Avatar, Badge, Button, CommentComposer, CommentList, CommentThread, Disclosure, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Feed, FeedItem, IconButton, Markdown, Section, Text } from "@twodb/blocks";
import { Bot, Ellipsis, Link, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { ActivityRow, CommentRow, TicketDetails } from "../api/tacktick.ts";
import { describe, oldDescription } from "../lib/activity.ts";
import { withIds, withNames } from "../lib/mentions.ts";
import { timeline } from "../lib/talk.ts";
import { begun } from "../lib/unsaved.ts";
import { useTacktick } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";
import { Writer } from "../parts/Writer.tsx";

const ONCE = 50;

/** Comments first, ticket history below them, and the composer last. */
export function Talk({ of: d, fixed }: { of: TicketDetails; fixed: boolean }) {
  const { host, me, nameOf, people } = useTacktick();
  const { toast } = useToasts();
  const ticket = d.info.ticket.id;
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
  const { entries, cut } = useMemo(() => pages ? { entries: timeline(pages.flatMap((p) => p.comments), pages.flatMap((p) => p.activity)).entries, cut: false } : timeline(d.comments, d.activity, ONCE), [pages, d.comments, d.activity]);
  const comments = entries.flatMap((entry) => "comment" in entry ? [entry.comment] : []);
  const activity = entries.flatMap((entry) => "activity" in entry ? [entry.activity] : []);
  const draftId = `comment ${ticket}`;
  const [draft, setDraft] = useState(() => begun.get(draftId));
  const comment = useAction((text: string) => host.call("tacktick.ticket.comment", { ticket, text }), ["ticket", "tickets"]);
  const send = async (text: string) => {
    try { await comment.mutateAsync(withIds(text, people)); begun.set(draftId, ""); setDraft(""); }
    catch (e) { toast(messageOf(e), { tone: "error" }); throw e; }
  };
  return <>
    <Section title="Comments">
      {comments.length ? <CommentList label="Comments">{comments.map((comment) => <OneComment key={comment.id} of={comment} mine={!fixed && comment.author_id === me.user} onRemove={() => setRemove(comment)} />)}</CommentList> : <Text variant="hint">No comments yet.</Text>}
      {more.error ? <Text variant="danger" role="alert">{messageOf(more.error)}</Text> : null}
      {cut || more.hasNextPage ? <Button variant="quiet" size="compact" loading={older && more.isFetching} onClick={() => older ? void (more.data ? more.fetchNextPage() : more.refetch()) : setOlder(true)}>Show older</Button> : null}
    </Section>
    <Section title="What happened">
      {activity.length ? <Feed label="Ticket changes">{activity.map((entry) => <Happened key={entry.id} of={entry} />)}</Feed> : <Text variant="hint">No changes yet.</Text>}
    </Section>
    {fixed ? null : <CommentComposer label="Write a comment" placeholder="Write a comment. @ mentions somebody" draft={withNames(draft, people)} onDraft={(text) => { setDraft(text); begun.set(draftId, text); }} onSubmit={send} />}
    {remove ? <AskDialog title="Delete this comment?" submit="Delete" areas={["ticket", "tickets"]} run={() => host.call("tacktick.ticket.delete_comment", { ticket, id: remove.id })} onClose={() => setRemove(undefined)}>It is gone for everybody. This cannot be undone. {nameOf(remove.author_id)} wrote it.</AskDialog> : null}
  </>;
}

const By = () => <Badge size="sm" icon={<Bot />}>Automatic</Badge>;
function OneComment({ of: c, mine, onRemove }: { of: CommentRow; mine: boolean; onRemove: () => void }) {
  const { host, nameOf, show, people } = useTacktick();
  const { toast } = useToasts();
  const [edit, setEdit] = useState(false);
  const change = useAction((text: string) => host.call("tacktick.ticket.comment", { ticket: c.ticket_id, id: c.id, text }), ["ticket"]);
  const save = (text: string) => change.mutateAsync(text).then(() => (setEdit(false), true), (e) => (toast(messageOf(e), { tone: "error" }), false));
  const who = nameOf(c.author_id);
  return <CommentThread
    comment={{ id: c.id, name: who, time: show.full(c.created_at) + (c.edited_at ? ", edited" : ""), text: withNames(c.text, people), agent: c.automatic, body: edit ? <Writer id={`comment ${c.id}`} label="Comment" start={c.text} submit="Save" autoFocus onSave={save} onCancel={() => setEdit(false)} /> : <Markdown mention={(id) => people.find((p) => p.user === id.toUpperCase())?.name}>{c.text}</Markdown> }}
    actions={<>
      {mine && !edit ? <IconButton label="Edit the comment" onClick={() => setEdit(true)}><Pencil /></IconButton> : null}
      <DropdownMenu><DropdownMenuTrigger asChild><IconButton label={`More about the comment by ${who}`}><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(`${location.origin}${location.pathname}#comment-${c.id}`).then(() => toast("Comment link copied."), () => toast("The browser did not allow it.", { tone: "error" }))}><Link />Copy link</DropdownMenuItem>
        {mine ? <DropdownMenuItem variant="destructive" onSelect={onRemove}><Trash2 />Delete</DropdownMenuItem> : null}
      </DropdownMenuContent></DropdownMenu>
    </>}
  />;
}
function Happened({ of: a }: { of: ActivityRow }) {
  const { nameOf, show } = useTacktick();
  const who = a.user_id ? nameOf(a.user_id) : "TwoDB";
  const before = oldDescription(a);
  return <FeedItem media={<Avatar size="xs" name={who} />} title={`${who} ${describe(a, { person: nameOf, day: show.shortDay })}`} time={show.full(a.at)} actions={a.automatic ? <By /> : null}>{before ? <Disclosure label="The description before"><Markdown>{before}</Markdown></Disclosure> : null}</FeedItem>;
}
