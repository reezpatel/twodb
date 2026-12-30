import { ArrowLeft, Bot, CheckCircle2, Eye, EyeOff, ExternalLink, FilePlus2, Link2, MoreHorizontal, Pencil, Plus, Repeat2, SearchX, Send, X } from "lucide-react";
import { useState } from "react";
import { Alert, Avatar, Button, CheckRow, CheckRows, Chip, EmptyState, Feed, FeedItem, Field, FileCard, FilePicker, Grid, IconButton, Input, Markdown, MultiSelect, OpenRow, OpenRows, Progress, Section, Select, Stack, Tag, Text, Textarea, Toolbar } from "../../src";
import { board, labelColors, person, statuses } from "./mock";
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

export function TicketDetails(props: ScreenProps & { ticket: Ticket }) {
  const { ticket } = props;
  const [title, setTitle] = useState(ticket.title);
  const [description, setDescription] = useState(ticket.description);
  const [editing, setEditing] = useState(props.state === "edit");
  const [watching, setWatching] = useState(true);
  const [history, setHistory] = useState(props.state === "history");
  const [items, setItems] = useState([
    { id: "one", text: "Verify keyboard-only purchase", done: true },
    { id: "two", text: "Announce field errors to screen readers", done: true },
    { id: "three", text: "Restore focus after the payment sheet", done: true },
    { id: "four", text: "Test at 200% zoom", done: false },
    { id: "five", text: "Record a final accessibility pass", done: false },
  ]);
  const [comment, setComment] = useState("");
  const done = items.filter((i) => i.done).length;
  const boardInfo = board(ticket.board);
  const save = () => { setEditing(false); props.toast(props.state === "save-error" ? "Could not save. Your draft is still here." : "Ticket saved in this preview.", props.state === "save-error" ? "error" : "success"); };
  return <Stack grow fill scroll="y">
    <Toolbar label="Ticket actions">
      <IconButton label="Close ticket details" onClick={props.onBack ?? (() => props.openTicket(null))}><X /></IconButton>
      <Button variant="quiet" size="compact" onClick={() => props.go(`/tacktick/boards/${ticket.board}/list`)}>{boardInfo.name}</Button>
      <Text variant="mono">{boardInfo.prefix}-{ticket.number}</Text>
      <div className="flex-1" />
      <IconButton label={watching ? "Stop watching" : "Watch ticket"} active={watching} aria-pressed={watching} onClick={() => setWatching(!watching)}>{watching ? <Eye /> : <EyeOff />}</IconButton>
      <TicketMenu onArchive={() => props.toast("Ticket archived in this preview.")} onMove={() => props.openDialog("move")} onDelete={() => props.openDialog("delete")} />
    </Toolbar>
    {props.state === "save-error" ? <Alert tone="danger" layout="banner" icon title="Could not save this ticket">Your edits are still here. Try again when the connection is back.</Alert> : null}
    {props.state === "offline" ? <Alert tone="info" layout="banner" icon title="Saved on this device">Your edits will sync when you are back online.</Alert> : null}
    {boardInfo.archived ? <Alert tone="info" icon title="This board is archived">This ticket is read-only until the board is restored.</Alert> : null}
    <Stack padding="lg" gap="lg" className="mx-auto w-full max-w-4xl">
      <Stack gap="sm">
        <Stack direction="row" gap="sm" align="center" wrap><Chip readOnly dot size="sm" tone={ticket.done ? "success" : ticket.status === "doing" ? "warning" : "info"}>{statuses.find((s) => s.id === ticket.status)?.name}</Chip><Text variant="caption">{ticket.type}</Text>{ticket.blocked ? <Chip readOnly size="sm" tone="danger" icon={<Link2 />}>Blocked by {ticket.blocked}</Chip> : null}</Stack>
        {editing ? <Input aria-label="Ticket title" value={title} onChange={(e) => setTitle(e.target.value)} className="typ-heading-3" /> : <h1 className="typ-heading-2">{ticket.title}</h1>}
      </Stack>
      <Section title="Properties" description="Everything needed to plan and find this ticket.">
        <Grid columns="auto-md" gap="md">
          <Field label="Status"><Select aria-label="Status" defaultValue={ticket.done ? "done" : ticket.status} options={statuses.map((s) => ({ value: s.id, label: s.name }))} onValueChange={() => props.toast("Status changed in this preview.")} /></Field>
          <Field label="Assignee"><Select aria-label="Assignee" defaultValue={ticket.assignee} options={["you", "dev", "mira", "leo", "none"].map((id) => ({ value: id, label: id === "none" ? "Nobody" : person(id) }))} /></Field>
          <Field label="Priority"><Select aria-label="Priority" defaultValue={ticket.priority ?? ""} options={[{ value: "", label: "None" }, { value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }, { value: "urgent", label: "Urgent" }]} /></Field>
          <Field label="Type"><Select aria-label="Type" defaultValue={ticket.type} options={["Task", "Bug", "Design", "Research", "Documentation"].map((v) => ({ value: v, label: v }))} /></Field>
          <Field label="Labels"><MultiSelect label="Labels" values={ticket.labels} options={Object.keys(labelColors).map((v) => ({ value: v, label: v }))} onToggle={() => props.toast("Labels changed in this preview.")}><Stack direction="row" gap="xs" wrap>{ticket.labels.length ? ticket.labels.map((label) => <Tag key={label} color={labelColors[label]}>{label}</Tag>) : <Text variant="hint">No labels</Text>}</Stack></MultiSelect></Field>
          <Field label="Estimate"><Select aria-label="Estimate" defaultValue={ticket.estimate} options={["", "1 pt", "2 pts", "3 pts", "5 pts", "8 pts"].map((v) => ({ value: v, label: v || "None" }))} /></Field>
          <Field label="Start day"><Input type="date" defaultValue={ticket.start ?? ""} /></Field>
          <Field label="Due day"><Input type="date" defaultValue={ticket.due ?? ""} /></Field>
          <Field label="Due time"><Input type="time" defaultValue={ticket.time ?? ""} /></Field>
          <Field label="Repeats"><Button variant="control" onClick={() => props.openDialog("repeat")}><Repeat2 />{ticket.repeating ?? "Does not repeat"}</Button></Field>
          <Field label="Client" hint="A custom field of this board."><Input defaultValue={ticket.board === "studio" ? "Northstar" : "TwoDB"} /></Field>
          <Field label="Ready for release"><Select aria-label="Ready for release" defaultValue="no" options={[{ value: "yes", label: "Yes" }, { value: "no", label: "Not yet" }]} /></Field>
        </Grid>
      </Section>
      <Section title="Description" description="Markdown is supported; external images are not loaded." actions={editing ? <><Button variant="ghost" size="compact" onClick={() => setEditing(false)}>Cancel</Button><Button size="compact" onClick={save}>Save</Button></> : <Button variant="quiet" size="compact" onClick={() => setEditing(true)}><Pencil />Edit</Button>}>
        {editing ? <Textarea aria-label="Ticket description" height="md" value={description} onChange={(e) => setDescription(e.target.value)} /> : description ? <Markdown>{description}</Markdown> : <Text variant="hint">No description yet. Add the context somebody needs to finish this ticket.</Text>}
      </Section>
      <Section title="Checklist" description={`${done} of ${items.length} done`} actions={<Text variant="caption">{Math.round(done / items.length * 100)}%</Text>}>
        <Progress value={done / items.length * 100} label="Checklist progress" />
        <CheckRows label="Checklist">{items.map((item) => <CheckRow key={item.id} label={item.text} done={item.done} onDone={(next) => setItems((all) => all.map((i) => i.id === item.id ? { ...i, done: next } : i))} actions={<IconButton label={`Options for ${item.text}`}><MoreHorizontal /></IconButton>}><span className={item.done ? "typ-hint line-through" : "typ-body"}>{item.text}</span></CheckRow>)}</CheckRows>
        <Input aria-label="Add to checklist" placeholder="Add to the checklist" startIcon={<Plus />} onKeyDown={(e) => { if (e.key === "Enter" && e.currentTarget.value.trim()) { setItems((all) => [...all, { id: `${Date.now()}`, text: e.currentTarget.value, done: false }]); e.currentTarget.value = ""; } }} />
      </Section>
      <Section title="Sub-tickets" description="2 of 4 done" actions={<Button variant="quiet" size="compact" onClick={() => props.openDialog("quick-add")}><Plus />Add sub-ticket</Button>}>
        <OpenRows label="Sub-tickets"><OpenRow title="PRD-139 · Restore focus in the payment sheet" description="In progress · Asha Rao" media={<CheckCircle2 />} onOpen={() => props.toast("Sub-ticket navigation is represented in the preview.", "info")} /><OpenRow title="PRD-140 · Audit error announcements" description="To do · Dev Mehta" media={<CheckCircle2 />} onOpen={() => props.toast("Sub-ticket navigation is represented in the preview.", "info")} /></OpenRows>
      </Section>
      <Section title="Relations" actions={<Button variant="quiet" size="compact" onClick={() => props.openDialog("relation")}><Plus />Add relation</Button>}>
        <OpenRows label="Ticket relations"><OpenRow title="Blocked by PRD-131 · Approve empty-state illustrations" description="In review · Mira Sen" media={<Link2 />} onOpen={() => props.openTicket("t-empty")} actions={<Chip readOnly size="xs" tone="warning">Blocking</Chip>} /><OpenRow title="Relates to PRD-134 · Polish mobile navigation" description="In progress · Asha Rao" media={<Link2 />} onOpen={() => props.openTicket("t-mobile")} /></OpenRows>
      </Section>
      <Section title="Files & links" description="2 files · 1 web link" actions={<FilePicker onFiles={() => props.toast("File attached in this preview.")}>{(choose) => <Button variant="quiet" size="compact" onClick={choose}><FilePlus2 />Attach</Button>}</FilePicker>}>
        <Stack direction="row" gap="sm" wrap><FileCard name="checkout-focus-audit.pdf" kind="application/pdf" size={1284000} onOpen={() => props.toast("Opening the attachment is not part of this preview.", "info")} /><FileCard name="focus-order.png" kind="image/png" size={842000} progress={props.state === "upload" ? 0.64 : undefined} error={props.state === "upload-error" ? "Upload failed. Try again." : undefined} /></Stack>
        <OpenRows label="Web links"><OpenRow title="WCAG 2.2 · Focus order" description="w3.org/WAI/WCAG22/Understanding/focus-order.html" media={<ExternalLink />} onOpen={() => props.toast("External links open outside the particle.", "info")} /></OpenRows>
      </Section>
      <Section title="Activity" description="Comments and changes, newest first." actions={<Button variant={history ? "selectedHighlight" : "quiet"} size="compact" aria-pressed={history} onClick={() => setHistory(!history)}>{history ? "Only comments" : "What happened"}</Button>}>
        <Stack direction="row" gap="sm" align="start"><Avatar name="Asha Rao" size="sm" /><Stack grow gap="xs"><Textarea aria-label="Write a comment" placeholder="Write a comment. @ mentions somebody" value={comment} onChange={(e) => setComment(e.target.value)} height="content" /><Stack direction="row" justify="between" align="center"><Text variant="hint">Markdown · @ to mention</Text><Button size="compact" disabled={!comment.trim()} onClick={() => { setComment(""); props.toast("Comment added in this preview."); }}><Send />Comment</Button></Stack></Stack></Stack>
        <Feed label="Comments and activity">
          <FeedItem media={<Avatar name="Mira Sen" size="sm" />} title={<><strong>Mira Sen</strong> commented</>} time="09:42" variant="card"><Markdown>{`@Asha the focus order is fixed. Could you check the last screen?\n\nThe remaining issue is the error summary after a declined card.`}</Markdown></FeedItem>
          {history ? <FeedItem media={<Avatar name="Dev Mehta" size="sm" />} title={<><strong>Dev Mehta</strong> changed the ticket</>} time="09:16"><Text variant="hint">Priority: High → Urgent · Due: 30 December → 27 December</Text></FeedItem> : null}
          <FeedItem media={<Avatar name="Asha Rao" size="sm" />} title={<><strong>Asha Rao</strong> commented</>} time="Yesterday" variant="card"><Text>Keyboard navigation is working through the address and delivery steps. I’ll check payment next.</Text></FeedItem>
          {history ? <FeedItem media={<Bot />} title={<><strong>TwoDB</strong> updated watchers</>} time="Yesterday"><Text variant="hint">Mira Sen now watches this ticket after being mentioned.</Text></FeedItem> : null}
        </Feed>
      </Section>
    </Stack>
  </Stack>;
}
