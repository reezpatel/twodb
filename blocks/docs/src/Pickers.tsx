import { useState } from "react";
import { Button } from "@twodb/blocks/atoms";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle, AlertDialogTrigger, ConfirmDialog, DatePicker, DateRangePicker, DateTimePicker, TimePicker, MonthGrid, type DateRange, type MonthDay } from "@twodb/blocks/elements";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function AlertDialogExample() {
 return <AtomShowcase category="elements" title="Alert dialog" description="A blocking alert that requires an explicit response."><AtomSection id="alert-dialog-default" title="Default"><div className="px-4 py-5"><AlertDialog><AlertDialogTrigger asChild><Button variant="danger">Delete workspace</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogTitle>Delete this workspace?</AlertDialogTitle><AlertDialogDescription>This action cannot be undone. Choose an explicit response to continue.</AlertDialogDescription><AlertDialogFooter><AlertDialogCancel asChild><Button variant="secondary">Cancel</Button></AlertDialogCancel><AlertDialogAction asChild><Button variant="danger">Delete workspace</Button></AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog></div></AtomSection><AtomUsage label="Alert dialog" code={`<AlertDialog>\n  <AlertDialogTrigger asChild><Button>Delete</Button></AlertDialogTrigger>\n  <AlertDialogContent>...</AlertDialogContent>\n</AlertDialog>`} /></AtomShowcase>;
}

export function ConfirmDialogShowcase() {
 const [open, setOpen] = useState(false);
 return <AtomShowcase category="elements" title="Confirm dialog" description="A focused dialog for a potentially destructive decision."><AtomSection id="confirm-dialog-default" title="Default"><div className="px-4 py-5"><Button onClick={() => setOpen(true)}>Review action</Button><ConfirmDialog open={open} onOpenChange={setOpen} title="Remove this pin?" description="It will move to the archive. You can restore it later." confirmLabel="Remove pin" tone="danger" onConfirm={() => setOpen(false)} /></div></AtomSection><AtomUsage label="Confirm dialog" code={`<ConfirmDialog open={open} onOpenChange={setOpen} title="Remove this pin?" description="You can restore it later." onConfirm={remove} />`} /></AtomShowcase>;
}

export function DatePickerExample() {
 const [date, setDate] = useState("2026-12-27");
 return <AtomShowcase category="elements" title="Date picker" description="Choose one local calendar date from a month grid."><AtomSection id="date-picker-default" title="Default"><div className="flex flex-wrap items-center gap-4 px-4 py-5"><DatePicker value={date} onChange={setDate} /><p className="typ-code">{date}</p></div></AtomSection><AtomSection id="date-picker-empty" title="Empty"><div className="px-4 py-5"><DatePicker /></div></AtomSection><AtomUsage label="Date picker" code={`<DatePicker value={date} onChange={setDate} />`} /></AtomShowcase>;
}

export function DateRangePickerExample() {
 const [range, setRange] = useState<DateRange>({ from: "2026-12-10", to: "2026-12-18" });
 return <AtomShowcase category="elements" title="Date range picker" description="Choose an inclusive start and end date."><AtomSection id="date-range-default" title="Default"><div className="flex flex-wrap items-center gap-4 px-4 py-5"><DateRangePicker value={range} onChange={setRange} /><p className="typ-code">{range.from} → {range.to}</p></div></AtomSection><AtomUsage label="Date range picker" code={`<DateRangePicker value={range} onChange={setRange} />`} /></AtomShowcase>;
}

export function TimePickerExample() {
 const [time, setTime] = useState("09:30");
 return <AtomShowcase category="elements" title="Time picker" description="Choose a time using the platform time control."><AtomSection id="time-picker-default" title="Default"><div className="flex flex-wrap items-center gap-4 px-4 py-5"><TimePicker value={time} onChange={setTime} /><p className="typ-code">{time}</p></div></AtomSection><AtomSection id="time-picker-disabled" title="Disabled"><div className="px-4 py-5"><TimePicker disabled value="14:00" /></div></AtomSection><AtomUsage label="Time picker" code={`<TimePicker value={time} onChange={setTime} />`} /></AtomShowcase>;
}

export function DateTimePickerExample() {
 const [value, setValue] = useState("2026-12-27T09:30");
 return <AtomShowcase category="elements" title="Date-time picker" description="Choose a calendar date and time together."><AtomSection id="date-time-default" title="Default"><div className="flex flex-wrap items-center gap-4 px-4 py-5"><DateTimePicker value={value} onChange={setValue} /><p className="typ-code">{value}</p></div></AtomSection><AtomUsage label="Date-time picker" code={`<DateTimePicker value={value} onChange={setValue} />`} /></AtomShowcase>;
}

const start = new Date(2026, 10, 29);
const calendarDays: MonthDay[] = Array.from({ length: 35 }, (_, index) => { const date = new Date(start); date.setDate(start.getDate() + index); const id = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; return { id, name: date.toLocaleDateString(), weekday: date.toLocaleDateString(undefined, { weekday: "short" }), number: String(date.getDate()), outside: date.getMonth() !== 11, events: index === 9 ? [{ id: "review", title: "Design review", color: "#4f63ad", time: "10:00" }] : index === 16 ? [{ id: "release", title: "Release", color: "#3f8a5c", time: "14:00" }] : [] }; });
export function CalendarExample() {
 const [selected, setSelected] = useState("No day selected");
 return <AtomShowcase category="elements" title="Calendar" description="A month view with days and scheduled events."><AtomSection id="calendar-month" title="Month grid"><div className="h-[32rem] p-4"><MonthGrid days={calendarDays} onOpen={setSelected} onDay={(index) => setSelected(calendarDays[index]!.name)} /></div><p className="typ-caption border-t border-outline px-4 py-3">{selected}</p></AtomSection><AtomUsage label="Calendar" code={`<MonthGrid days={days} onOpen={openEvent} onDay={openDay} />`} /></AtomShowcase>;
}

