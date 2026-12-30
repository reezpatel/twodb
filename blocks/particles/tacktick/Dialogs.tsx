import { Repeat2 } from "lucide-react";
import { useState } from "react";
import { Alert, Button, ColorPicker, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FormDialog, Grid, Input, Kbd, OpenRow, OpenRows, Select, Stack, Switch, Text, Textarea } from "../../src";
import { boards } from "./mock";
import { QuickAdd, TicketLine } from "./show";
import type { ScreenProps } from "./types";

export function Dialogs(props: ScreenProps & { close: () => void }) {
  const { dialog, close, toast } = props;
  if (!dialog) return null;
  const changed = (message: string) => { close(); toast(message); };
  if (dialog === "quick-add") return <FormDialog open onOpenChange={(on) => !on && close()} title="New ticket" description="One line is enough. Tacktick understands the details as you type." size="lg" submitLabel="Add ticket" hideSubmit onSubmit={() => undefined}><QuickAdd expanded filled={props.state !== "blank"} error={props.state === "error"} onDone={() => changed("PRD-142 added to Product launch in this preview.")} /><Alert tone="info"><Text type="body-bold">Try natural language</Text><Text>Pay rent tomorrow 5pm !high #home @asha every month /home</Text><Text variant="hint">Dates · times · !priority · #label · @person · every… · /board</Text></Alert></FormDialog>;
  if (dialog === "habit" || dialog === "edit-habit") return <HabitDialog edit={dialog === "edit-habit"} close={close} save={() => changed(dialog === "edit-habit" ? "Habit updated in this preview." : "Habit created in this preview.")} />;
  if (dialog === "repeat") return <RepeatDialog close={close} save={() => changed("Repeating schedule saved in this preview.")} />;
  if (dialog === "move") return <FormDialog open onOpenChange={(on) => !on && close()} title="Move to another board" description="The ticket gets a new number there. Unsupported statuses, labels, and fields are left out." submitLabel="Move ticket" onSubmit={() => changed("Ticket moved to Home as HOME-52 in this preview.")}><Field label="Destination board"><Select defaultValue="home" options={boards.filter((b) => b.id !== "product").map((b) => ({ value: b.id, label: `${b.name} (${b.prefix})` }))} /></Field><Alert tone="info">The old ticket number will still find it through its activity history.</Alert></FormDialog>;
  if (dialog === "delete") return <Confirm close={close} title="Delete PRD-128?" description="“Refine checkout accessibility” and its comments and files will be gone for everybody. This cannot be undone. Archiving can be undone." submit="Delete ticket" onSubmit={() => changed("Ticket deleted in this preview.")} />;
  if (dialog === "delete-board") return <Confirm close={close} title="Delete Product launch?" description="All 9 tickets, their comments, files, statuses, labels, and fields will be permanently deleted. This cannot be undone." submit="Delete board" onSubmit={() => changed("Board deleted in this preview.")} />;
  if (dialog === "delete-habit") return <Confirm close={close} title="Delete this habit?" description="Its complete check-in history will be removed. Pausing keeps the history and stops reminders." submit="Delete habit" onSubmit={() => changed("Habit deleted in this preview.")} />;
  if (dialog === "pause-habit") return <Confirm close={close} title="Pause this habit?" description="It will stop appearing in Today and reminders will stop. Its history and streak stay intact." submit="Pause habit" danger={false} onSubmit={() => changed("Habit paused in this preview.")} />;
  if (dialog === "relation") return <FormDialog open onOpenChange={(on) => !on && close()} title="Add a ticket relation" description="Find a ticket by number, title, or description." submitLabel="Add relation" onSubmit={() => changed("Relation added in this preview.")}><Field label="Relation"><Select defaultValue="blocks" options={[{ value: "blocks", label: "Blocks" }, { value: "blocked", label: "Is blocked by" }, { value: "relates", label: "Relates to" }, { value: "duplicates", label: "Duplicates" }]} /></Field><Field label="Ticket"><Input autoFocus defaultValue="PRD-131" /></Field><OpenRows label="Matching tickets"><OpenRow title="PRD-131 · Approve empty-state illustrations" description="In review · Mira Sen" onOpen={() => undefined} /></OpenRows></FormDialog>;
  if (dialog === "field" || dialog === "edit-field") return <FormDialog open onOpenChange={(on) => !on && close()} title={dialog === "edit-field" ? "Edit custom field" : "New custom field"} description="Available on every ticket of this board. Its kind cannot be changed later." submitLabel={dialog === "edit-field" ? "Save field" : "Create field"} onSubmit={() => changed("Custom field saved in this preview.")}><Field label="Name"><Input autoFocus defaultValue={dialog === "edit-field" ? "Client" : ""} placeholder="For example, Client" /></Field><Field label="Kind"><Select defaultValue="text" options={["Text", "Number", "Day", "Choice", "Checkbox", "Link"].map((v) => ({ value: v.toLowerCase(), label: v }))} /></Field><Field label="Choices" hint="One per line; only for a choice field."><Textarea defaultValue={"TwoDB\nNorthstar\nInternal"} /></Field><Stack direction="row" justify="between" align="center"><Text>Required to close a ticket</Text><Switch aria-label="Required field" /></Stack></FormDialog>;
  if (dialog === "board-part") return <FormDialog open onOpenChange={(on) => !on && close()} title="New board part" description="Give it a clear name and a distinct color." submitLabel="Create" onSubmit={() => changed("Board part created in this preview.")}><Field label="Name"><Input autoFocus placeholder="For example, Ready for QA" /></Field><Field label="Color"><ColorPicker value="#6684c4" onChange={() => undefined} /></Field></FormDialog>;
  if (dialog === "shortcuts") return <Shortcuts close={close} />;
  if (dialog.startsWith("day:")) return <DayDialog {...props} day={dialog.slice(4)} close={close} />;
  return null;
}

function Confirm({ close, title, description, submit, onSubmit, danger = true }: { close: () => void; title: string; description: string; submit: string; onSubmit: () => void; danger?: boolean }) {
  return <FormDialog open onOpenChange={(on) => !on && close()} title={title} description={description} submitLabel={submit} submitVariant={danger ? "danger" : "primary"} onSubmit={onSubmit}><Alert tone={danger ? "warning" : "info"} icon>{danger ? "This action affects everybody who can see it." : "You can resume it at any time."}</Alert></FormDialog>;
}

function HabitDialog({ edit, close, save }: { edit: boolean; close: () => void; save: () => void }) {
  const [how, setHow] = useState(edit ? "daily" : "weekdays");
  const [times, setTimes] = useState(edit ? "8" : "1");
  const [goal, setGoal] = useState(edit ? "30" : "21");
  const [days, setDays] = useState([1, 3, 5]);
  return <FormDialog open onOpenChange={(on) => !on && close()} title={edit ? "Edit habit" : "New habit"} description="Choose a realistic target. You can pause without losing your history." submitLabel={edit ? "Save habit" : "Create habit"} onSubmit={save}>
    <Field label="Name"><Input autoFocus defaultValue={edit ? "Drink water" : ""} placeholder="For example, Drink water" /></Field>
    <Field label="Color"><ColorPicker value={edit ? "#6684c4" : "#67a37c"} onChange={() => undefined} /></Field>
    <Grid columns={2} gap="sm"><Field label="How often"><Select value={how} onValueChange={setHow} options={[{ value: "daily", label: "Every day" }, { value: "weekdays", label: "On some weekdays" }, { value: "weekly", label: "Times per week" }, { value: "every", label: "Every few days" }, { value: "monthly", label: "Once a month" }]} /></Field><Field label="Times per day" hint="Up to 1000"><Input inputMode="numeric" value={times} onChange={(e) => setTimes(e.target.value)} /></Field></Grid>
    {how === "weekdays" ? <Field label="On"><Stack direction="row" gap="xs" wrap>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, i) => <Button key={day} variant={days.includes(i + 1) ? "primary" : "control"} size="compact" aria-pressed={days.includes(i + 1)} onClick={() => setDays((all) => all.includes(i + 1) ? all.filter((d) => d !== i + 1) : [...all, i + 1])}>{day}</Button>)}</Stack></Field> : null}
    {how === "weekly" ? <Field label="Times per week"><Input inputMode="numeric" defaultValue="3" /></Field> : null}
    {how === "every" ? <Field label="Every so many days"><Input inputMode="numeric" defaultValue="2" /></Field> : null}
    {how === "monthly" ? <Field label="Day of the month"><Input inputMode="numeric" defaultValue="1" /></Field> : null}
    <Grid columns={2} gap="sm"><Field label="Starts on"><Input type="date" defaultValue="2026-12-28" /></Field><Field label="Streak goal (days)"><Input inputMode="numeric" value={goal} onChange={(e) => setGoal(e.target.value)} /></Field></Grid>
    <Field label="Reminder" hint="Local device notification; no server is needed."><Input type="time" defaultValue={edit ? "20:00" : ""} /></Field>
  </FormDialog>;
}

function RepeatDialog({ close, save }: { close: () => void; save: () => void }) {
  const [unit, setUnit] = useState("week");
  const [end, setEnd] = useState("never");
  const [days, setDays] = useState([0]);
  return <FormDialog open onOpenChange={(on) => !on && close()} title="Repeat this ticket" description="Completing one creates the next. Comments, files, and sub-tickets are not copied." submitLabel="Save repeat" onSubmit={save} footerStart={<Button variant="outlineDanger" onClick={save}>Do not repeat</Button>}>
    <Stack direction="row" gap="sm" align="end"><Field label="Every"><Input aria-label="Repeat interval" inputMode="numeric" defaultValue="1" span="xs" /></Field><Select aria-label="Repeat unit" span="md" value={unit} onValueChange={setUnit} options={["day", "week", "month", "year"].map((v) => ({ value: v, label: v[0]!.toUpperCase() + v.slice(1) }))} /></Stack>
    {unit === "week" ? <Field label="On"><Stack direction="row" gap="xs" wrap>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, i) => <Button key={day} variant={days.includes(i) ? "primary" : "control"} size="compact" aria-pressed={days.includes(i)} onClick={() => setDays((all) => all.includes(i) ? all.filter((d) => d !== i) : [...all, i])}>{day}</Button>)}</Stack></Field> : null}
    <Field label="The next day counts from"><Select defaultValue="due" options={[{ value: "due", label: "The day it was due" }, { value: "done", label: "The day it was done" }]} /></Field>
    <Field label="Ends"><Select value={end} onValueChange={setEnd} options={[{ value: "never", label: "Never" }, { value: "count", label: "After so many times" }, { value: "until", label: "On a day" }]} /></Field>
    {end === "count" ? <Field label="Number of repeats"><Input inputMode="numeric" defaultValue="10" /></Field> : null}
    {end === "until" ? <Field label="Last day"><Input type="date" defaultValue="2027-03-28" /></Field> : null}
    <Alert tone="info" icon={<Repeat2 />}>Every Monday, from the due day. The next ticket is due Monday, 4 January.</Alert>
  </FormDialog>;
}

function Shortcuts({ close }: { close: () => void }) {
  const groups = [{ title: "Everywhere", keys: [["New ticket", "C"], ["Search", "/"], ["This help", "?"], ["Undo the last change", "Z"]] }, { title: "Go to", keys: [["Today", "G then T"], ["All open", "G then O"], ["Calendar", "G then C"], ["Habits", "G then H"], ["Notices", "G then N"]] }, { title: "In a ticket list", keys: [["Next ticket", "J"], ["Previous ticket", "K"], ["Open ticket", "Enter"], ["Complete or reopen", "E"], ["Select a ticket", "X"], ["Close details", "Esc"]] }];
  return <Dialog open onOpenChange={(on) => !on && close()}><DialogContent size="lg" scroll="body"><DialogHeader><DialogTitle>Keyboard shortcuts</DialogTitle><DialogDescription>Move through Tacktick without reaching for the pointer.</DialogDescription></DialogHeader><Grid columns="auto-md" gap="lg">{groups.map((group) => <Stack key={group.title} gap="sm"><Text type="body-bold">{group.title}</Text>{group.keys.map(([label, key]) => <Stack key={label} direction="row" justify="between" align="center" gap="md"><Text variant="hint">{label}</Text><Kbd>{key}</Kbd></Stack>)}</Stack>)}</Grid><DialogFooter><Button onClick={close}>Done</Button></DialogFooter></DialogContent></Dialog>;
}

function DayDialog(props: ScreenProps & { day: string; close: () => void }) {
  const day = props.day;
  const tickets = props.tickets.filter((t) => t.due === day || (t.start && t.due && t.start <= day && t.due >= day));
  return <Dialog open onOpenChange={(on) => !on && props.close()}><DialogContent scroll="body"><DialogHeader><DialogTitle>{new Date(`${day}T12:00:00Z`).toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}</DialogTitle><DialogDescription>{tickets.length} tickets scheduled or due</DialogDescription></DialogHeader><QuickAdd filled={false} onDone={() => { props.close(); props.toast("Ticket added on this day in this preview."); }} />{tickets.length ? <Stack gap="none">{tickets.map((t) => <div className="h-[60px]" key={t.id}><TicketLine ticket={t} onOpen={() => { props.close(); props.openTicket(t.id); }} onDone={() => props.toggleDone(t.id)} showBoard /></div>)}</Stack> : <Text variant="hint">Nothing on this day. Add the first ticket above.</Text>}<DialogFooter><Button variant="ghost" onClick={props.close}>Close</Button></DialogFooter></DialogContent></Dialog>;
}
