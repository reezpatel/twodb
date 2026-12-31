import { ExternalLink, FilePlus2, Link2, Plus, Repeat2 } from "lucide-react";
import { Attachments, Button, Drawer, FilePicker, IconButton, Input, KVField, MultiSelect, OpenRow, OpenRows, Select, Stack, Tag, Text, useLargeViewport } from "../../src";
import { labelColors, person, statuses } from "./mock";
import type { ScreenProps, Ticket } from "./types";

interface Props extends Pick<ScreenProps, "state" | "go" | "moveTicket" | "openDialog" | "toast"> {
  ticket: Ticket;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** A full-height details drawer. Desktop pushes the app; mobile floats above it. */
export function TicketSidebar({ ticket, open, onOpenChange, ...props }: Props) {
  const large = useLargeViewport();
  const attachments = [
    { id: "audit", kind: "pdf" as const, name: "checkout-focus-audit.pdf", size: "1.3 MB" },
    { id: "focus", kind: "image" as const, name: "focus-order.png", size: "842 KB", status: props.state === "upload" ? "uploading" as const : props.state === "upload-error" ? "error" as const : "ready" as const, progress: props.state === "upload" ? 64 : undefined },
  ];
  return <Drawer mode={large ? "push" : "overlay"} open={open} onOpenChange={onOpenChange} title="Ticket details" variant="flush" side="right" size={400} minSize={320} maxSize={480} resizable={large} mobileSheet={false} className="max-h-full">
    <Stack grow fill scroll="y" padding="lg" gap="lg">
      <div className="grid gap-3 border-y border-outline py-4">
        <KVField name="Status" value={<Select aria-label="Status" size="sm" span="auto" defaultValue={ticket.done ? "done" : ticket.status} options={statuses.map((status) => ({ value: status.id, label: status.name }))} onValueChange={(status) => props.moveTicket(ticket.id, status)} />} />
        <KVField name="Assignee" value={<Select aria-label="Assignee" size="sm" span="auto" defaultValue={ticket.assignee} options={["you", "dev", "mira", "leo", "none"].map((id) => ({ value: id, label: id === "none" ? "Nobody" : person(id) }))} />} />
        <KVField name="Priority" value={<Select aria-label="Priority" size="sm" span="auto" defaultValue={ticket.priority ?? ""} options={[{ value: "", label: "None" }, { value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }, { value: "urgent", label: "Urgent" }]} />} />
        <KVField name="Type" value={<Select aria-label="Type" size="sm" span="auto" defaultValue={ticket.type} options={["Task", "Bug", "Design", "Research", "Documentation"].map((value) => ({ value, label: value }))} />} />
        <KVField name="Labels" value={<MultiSelect label="Labels" values={ticket.labels} options={Object.keys(labelColors).map((value) => ({ value, label: value }))} onToggle={() => props.toast("Labels changed in this preview.")}><Stack direction="row" gap="xs" wrap justify="end">{ticket.labels.length ? ticket.labels.map((label) => <Tag key={label} color={labelColors[label]}>{label}</Tag>) : <Text variant="hint">No labels</Text>}</Stack></MultiSelect>} />
        <KVField name="Estimate" value={<Select aria-label="Estimate" size="sm" span="auto" defaultValue={ticket.estimate} options={["", "1 pt", "2 pts", "3 pts", "5 pts", "8 pts"].map((value) => ({ value, label: value || "None" }))} />} />
        <KVField name="Start day" value={<Input aria-label="Start day" size="sm" type="date" defaultValue={ticket.start ?? ""} />} />
        <KVField name="Due day" value={<Input aria-label="Due day" size="sm" type="date" defaultValue={ticket.due ?? ""} />} />
        <KVField name="Due time" value={<Input aria-label="Due time" size="sm" type="time" defaultValue={ticket.time ?? ""} />} />
        <KVField name="Repeats" value={<Button variant="quiet" size="compact" onClick={() => props.openDialog("repeat")}><Repeat2 />{ticket.repeating ?? "Does not repeat"}</Button>} />
      </div>
      <Stack gap="md"><Text as="h3" type="body-bold">Custom fields</Text><div className="grid gap-3"><KVField name="Client" value={<Input aria-label="Client" size="sm" defaultValue={ticket.board === "studio" ? "Northstar" : "TwoDB"} />} /><KVField name="Ready for release" value={<Select aria-label="Ready for release" size="sm" span="auto" defaultValue="no" options={[{ value: "yes", label: "Yes" }, { value: "no", label: "Not yet" }]} />} /></div></Stack>
      <Stack gap="md"><Stack direction="row" align="center" justify="between"><Text as="h3" type="body-bold">Relations</Text><IconButton label="Add relation" size="sm" onClick={() => props.openDialog("relation")}><Plus /></IconButton></Stack><OpenRows label="Ticket relations"><OpenRow title="Blocked by PRD-131" description="Approve empty-state illustrations" media={<Link2 />} onOpen={() => props.go("/tacktick/tickets/t-empty")} /><OpenRow title="Relates to PRD-134" description="Polish mobile navigation" media={<Link2 />} onOpen={() => props.go("/tacktick/tickets/t-mobile")} /></OpenRows></Stack>
      <Stack gap="md"><Stack direction="row" align="center" justify="between"><Text as="h3" type="body-bold">Files & links</Text><FilePicker onFiles={() => props.toast("File attached in this preview.")}>{(choose) => <IconButton label="Attach a file" size="sm" onClick={choose}><FilePlus2 /></IconButton>}</FilePicker></Stack><Attachments items={attachments} className="sm:grid-cols-1" onOpen={() => props.toast("Opening the attachment is not part of this preview.", "info")} onRemove={() => props.toast("File removed in this preview.")} onRetry={() => props.toast("Upload retried in this preview.")} /><OpenRows label="Web links"><OpenRow title="WCAG 2.2 · Focus order" description="w3.org/WAI/WCAG22/Understanding/focus-order.html" media={<ExternalLink />} onOpen={() => props.toast("External links open outside the particle.", "info")} /></OpenRows></Stack>
      <Text type="micro" className="text-right">Created 18 Dec 2026 at 10:44 · last changed by Asha</Text>
    </Stack>
  </Drawer>;
}

