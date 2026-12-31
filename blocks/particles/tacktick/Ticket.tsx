import { ArrowLeft, Bot, Ellipsis, Link, Link2, PanelRight, Plus, SearchX, Trash2 } from "lucide-react";
import { useState } from "react";
import { Alert, Avatar, Button, CheckRow, CheckRows, Chip, CommentComposer, CommentList, CommentThread, ContextMeter, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Feed, FeedItem, IconButton, Input, Section, Stack, TaskRow, TaskRows, Text, Textarea } from "../../src";
import { SimpleMarkdownEditor } from "../../compound/simple-markdown-editor";
import { TaskCardPriority } from "../../compound/task-card";
import { board } from "./mock";
import { LoadState } from "./show";
import { TicketMenu } from "./Shell";
import type { ScreenProps, Ticket } from "./types";

export function TicketPage(props: ScreenProps) {
  const ticketId = props.page.split("/").at(-1) ?? "t-checkout";
  const ticket = props.tickets.find((t) => t.id === ticketId);
  if (props.state === "loading") return <Stack grow>{LoadState({ state: "loading" })}</Stack>;
  if (!ticket || props.state === "missing") return <EmptyState size="fill" icon={<SearchX />} title="This ticket does not exist" description="It was deleted, or belongs to another workspace." action={<Button onClick={props.onBack ?? (() => props.go("/tacktick/today"))}><ArrowLeft />Back to tickets</Button>} />;
  return <TicketDetails key={`${ticket.id}-${props.state}`} {...props} ticket={ticket} />;
}

const initialComments = [
  { id: "mira", name: "Mira Sen", time: "09:42", text: "@Asha the focus order is fixed. Could you check the last screen?\n\nThe remaining issue is the error summary after a declined card.", resolved: false, replies: [{ id: "mira-reply", name: "Asha Rao", time: "09:51", text: "I’ll check the declined-card summary next." }] },
  { id: "asha", name: "Asha Rao", time: "Yesterday", text: "Keyboard navigation is working through the address and delivery steps. I’ll check payment next.", resolved: false, replies: [] },
];

function TaskComment({ comment, onResolve, onReply, onDelete }: { comment: (typeof initialComments)[number]; onResolve: () => void; onReply: (text: string) => void; onDelete: () => void }) {
  return <CommentThread
    me="Asha Rao"
    comment={comment}
    replies={comment.replies}
    resolved={comment.resolved}
    onResolve={onResolve}
    onReply={onReply}
    actions={<DropdownMenu><DropdownMenuTrigger asChild><IconButton label={`More about the comment by ${comment.name}`}><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => navigator.clipboard?.writeText(location.href)}><Link /> Copy link</DropdownMenuItem><DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 /> Delete</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}
  />;
}

function Checklist({ items, onChange }: { items: { id: string; text: string; done: boolean }[]; onChange: (items: { id: string; text: string; done: boolean }[]) => void }) {
  const done = items.filter((item) => item.done).length;
  const update = (id: string, change: Partial<{ text: string; done: boolean }>) => onChange(items.map((item) => item.id === id ? { ...item, ...change } : item));
  return <Section title="Checklist" actions={<ContextMeter variant="done" used={done} limit={items.length || 1} label={`Checklist complete: ${done} of ${items.length} done`} unitLabel="complete" onDoneChange={() => { const next = done !== items.length; onChange(items.map((item) => ({ ...item, done: next }))); }} />}>
    <CheckRows label="Checklist">{items.map((item) => <CheckRow key={item.id} label={item.text} done={item.done} size="sm" onDone={(next) => update(item.id, { done: next })}><Textarea aria-label={`Checklist item: ${item.text}`} value={item.text} onChange={(event) => update(item.id, { text: event.target.value.replace(/\n/g, " ") })} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} height="content" minLines={1} maxLines={2} appearance="bare" resize="none" className={`typ-body min-h-5 py-0 ${item.done ? "typ-hint line-through" : ""}`} /></CheckRow>)}</CheckRows>
    <Input aria-label="Add to checklist" placeholder="Add to the checklist" startIcon={<Plus />} onKeyDown={(event) => { if (event.key === "Enter" && event.currentTarget.value.trim()) { onChange([...items, { id: `${Date.now()}`, text: event.currentTarget.value, done: false }]); event.currentTarget.value = ""; } }} />
  </Section>;
}

function SubTickets({ props }: { props: ScreenProps & { ticket: Ticket } }) {
  const items = [
    { id: "focus", number: 139, title: "Restore focus in the payment sheet", done: false, assignee: "you", priority: "urgent" as const },
    { id: "errors", number: 140, title: "Audit error announcements", done: false, assignee: "dev", priority: "high" as const },
    { id: "keyboard", number: 125, title: "Verify keyboard-only purchase", done: true, assignee: "you", priority: "medium" as const },
    { id: "reader", number: 126, title: "Test with a screen reader", done: true, assignee: "mira", priority: "low" as const },
  ];
  const prefix = board(props.ticket.board).prefix;
  const open = (id: string) => props.page.startsWith("/tacktick/tickets/") ? props.toast("Sub-ticket navigation is represented in this preview.", "info") : props.go(`/tacktick/tickets/${id}`);
  return <TaskRows variant="plain" label="Sub-tickets">{items.map((item) => <TaskRow
    key={item.id}
    variant="plain"
    title={item.title}
    name={`${prefix}-${item.number}`}
    done={item.done}
    onDone={false}
    icon={<TaskCardPriority level={item.priority} />}
    end={<Chip readOnly size="xs" tone={item.done ? "success" : "neutral"} dot>{item.done ? "Done" : item.id === "focus" ? "In progress" : "To do"}</Chip>}
    onOpen={() => open(item.id)}
  />)}</TaskRows>;
}

/** Full task details, with the discussion in the main pane and planning in the attached sidebar. */
export function TicketDetails(props: ScreenProps & { ticket: Ticket }) {
  const { ticket } = props;
  const [title, setTitle] = useState(ticket.title);
  const [description, setDescription] = useState(ticket.description);
  const [comments, setComments] = useState(initialComments);
  const [items, setItems] = useState([
    { id: "one", text: "Verify keyboard-only purchase", done: true },
    { id: "two", text: "Announce field errors to screen readers", done: true },
    { id: "three", text: "Restore focus after the payment sheet", done: true },
    { id: "four", text: "Test at 200% zoom", done: false },
    { id: "five", text: "Record a final accessibility pass", done: false },
  ]);
  const details = props.detailsOpen ?? true;
  const boardInfo = board(ticket.board);
  const save = () => props.toast(props.state === "save-error" ? "Could not save. Your draft is still here." : "Ticket saved in this preview.", props.state === "save-error" ? "error" : "success");

  return <Stack grow fill data-slot="task-detail">
    {props.state === "save-error" ? <Alert tone="danger" layout="banner" icon title="Could not save this ticket">Your edits are still here. Try again when the connection is back.</Alert> : null}
    {props.state === "offline" ? <Alert tone="info" layout="banner" icon title="Saved on this device">Your edits will sync when you are back online.</Alert> : null}
    {boardInfo.archived ? <Alert tone="info" icon title="This board is archived">This ticket is read-only until the board is restored.</Alert> : null}
    <Stack direction="row" grow className="min-h-0">
      <Stack as="main" grow fill scroll="y" aria-label="Task content and discussion">
        <Stack padding="lg" gap="xl" className="mx-auto w-full max-w-4xl">
          <Stack gap="sm">
            <Stack direction="row" gap="md" align="start">
              <Textarea
                aria-label="Ticket title"
                font="heading-6"
                value={title}
                onChange={(event) => setTitle(event.target.value.replace(/\n/g, " "))}
                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (title.trim()) props.updateTodo(ticket.id, { title: title.trim() }); event.currentTarget.blur(); } }}
                onBlur={() => { if (title.trim() && title.trim() !== ticket.title) props.updateTodo(ticket.id, { title: title.trim() }); else setTitle(ticket.title); }}
                height="content"
                minLines={1}
                maxLines={3}
                appearance="bare"
                resize="none"
                className="typ-heading-6 min-h-8 min-w-0 flex-1 py-0"
              />
              <Stack direction="row" gap="xs" align="center" className="shrink-0">
                <IconButton label="Show ticket details" active={details} aria-pressed={details} aria-expanded={details} onClick={() => props.onDetailsOpenChange?.(!details)}><PanelRight /></IconButton>
                <TicketMenu onArchive={() => props.toast("Ticket archived in this preview.")} onMove={() => props.openDialog("move")} onDelete={() => props.openDialog("delete")} />
              </Stack>
            </Stack>
            {ticket.blocked ? <Stack direction="row" gap="sm" align="center" wrap><Chip readOnly size="sm" tone="danger" icon={<Link2 />}>Blocked by {ticket.blocked}</Chip></Stack> : null}
          </Stack>
          <SimpleMarkdownEditor label="Ticket description" value={description} onValueChange={setDescription} placeholder="Add the context somebody needs to finish this ticket…" onSubmit={save} showStatus={false} />
          <Checklist items={items} onChange={setItems} />
          <Section title="Sub-tickets" actions={<Stack direction="row" gap="sm" align="center"><ContextMeter variant="done" used={items.filter((item) => item.done).length} limit={items.length || 1} label={`Sub-tickets complete: ${items.filter((item) => item.done).length} of ${items.length} done`} unitLabel="complete" /><Button variant="quiet" size="compact" onClick={() => props.openDialog("quick-add")}><Plus />Add sub-ticket</Button></Stack>}>
            <SubTickets props={props} />
          </Section>
          <Section title="Comments">
            <CommentList label="Comments">{comments.map((comment) => <TaskComment key={comment.id} comment={comment} onResolve={() => setComments((all) => all.map((entry) => entry.id === comment.id ? { ...entry, resolved: !entry.resolved } : entry))} onDelete={() => setComments((all) => all.filter((entry) => entry.id !== comment.id))} onReply={(text) => setComments((all) => all.map((entry) => entry.id === comment.id ? { ...entry, replies: [...entry.replies, { id: `${Date.now()}`, name: "Asha Rao", time: "Now", text }] } : entry))} />)}</CommentList>
            <Feed label="Ticket changes"><FeedItem media={<Avatar name="Dev Mehta" size="sm" />} title={<><strong>Dev Mehta</strong> changed the ticket</>} time="09:16"><Text variant="hint">Priority: High → Urgent · Due: 30 December → 27 December</Text></FeedItem><FeedItem media={<Bot />} title={<><strong>TwoDB</strong> updated watchers</>} time="Yesterday"><Text variant="hint">Mira Sen now watches this ticket after being mentioned.</Text></FeedItem></Feed>
            <CommentComposer label="Write a comment" placeholder="Write a comment. @ mentions somebody" onSubmit={(text) => { setComments((all) => [{ id: `${Date.now()}`, name: "Asha Rao", time: "Now", text, resolved: false, replies: [] }, ...all]); props.toast("Comment added in this preview."); }} />
          </Section>
        </Stack>
      </Stack>

    </Stack>
  </Stack>;
}
