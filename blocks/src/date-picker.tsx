import * as React from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { Button } from "./button";
import { IconButton } from "./icon-button";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { cn } from "./utils";

export function dateValue(date: Date): string { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function parseDate(value?: string): Date { const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/); return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date(); }
function formatDate(value?: string): string { return value ? parseDate(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Choose a date"; }

export interface CalendarProps { month?: string; selected?: string[]; range?: { from?: string; to?: string }; onMonthChange?: (month: string) => void; onSelect?: (value: string) => void; className?: string }

/** A month grid with local calendar dates, avoiding UTC date shifts. */
export function Calendar({ month, selected = [], range, onMonthChange, onSelect, className }: CalendarProps) {
 const [localMonth, setLocalMonth] = React.useState(month ?? dateValue(new Date()).slice(0, 7));
 const visibleMonth = month ?? localMonth;
 const current = parseDate(`${visibleMonth}-01`);
 function move(offset: number) { const next = new Date(current.getFullYear(), current.getMonth() + offset, 1); const value = dateValue(next).slice(0, 7); setLocalMonth(value); onMonthChange?.(value); }
 const first = new Date(current.getFullYear(), current.getMonth(), 1);
 const start = new Date(current.getFullYear(), current.getMonth(), 1 - first.getDay());
 const days = Array.from({ length: 42 }, (_, index) => { const date = new Date(start); date.setDate(start.getDate() + index); return { value: dateValue(date), outside: date.getMonth() !== current.getMonth() }; });
 const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
 return <div data-slot="calendar" className={cn("w-72 max-w-full p-3", className)}><div className="mb-3 flex items-center justify-between gap-2"><IconButton label="Previous month" onClick={() => move(-1)}><ChevronLeft /></IconButton><p className="typ-body-bold" aria-live="polite">{current.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</p><IconButton label="Next month" onClick={() => move(1)}><ChevronRight /></IconButton></div><div className="grid grid-cols-7">{weekdays.map((day) => <span key={day} aria-hidden className="typ-caption py-1 text-center">{day.slice(0, 1)}</span>)}{days.map((day) => { const active = selected.includes(day.value) || day.value === range?.from || day.value === range?.to; const inRange = range?.from && range.to && day.value > range.from && day.value < range.to; return <button key={day.value} type="button" aria-label={formatDate(day.value)} aria-pressed={active} onClick={() => onSelect?.(day.value)} className={cn("typ-body flex size-9 items-center justify-center rounded-sm outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep", day.outside && "typ-hint", inRange && "rounded-none bg-elevation-3", active && "bg-ink typ-body-bold-inverse hover:bg-ink/90")}>{Number(day.value.slice(-2))}</button>; })}</div></div>;
}

export interface DatePickerProps { value?: string; onChange?: (value: string) => void; label?: string; placeholder?: string; disabled?: boolean }
export function DatePicker({ value, onChange, label = "Date", placeholder, disabled }: DatePickerProps) {
 const [open, setOpen] = React.useState(false);
 return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button variant="outline" disabled={disabled} aria-label={label}><CalendarDays />{value ? formatDate(value) : placeholder ?? formatDate()}</Button></PopoverTrigger><PopoverContent size="auto" padding="none"><Calendar selected={value ? [value] : []} onSelect={(next) => { onChange?.(next); setOpen(false); }} /></PopoverContent></Popover>;
}

export interface DateRange { from?: string; to?: string }
export interface DateRangePickerProps { value?: DateRange; onChange?: (value: DateRange) => void; label?: string; disabled?: boolean }
export function DateRangePicker({ value = {}, onChange, label = "Date range", disabled }: DateRangePickerProps) {
 const [open, setOpen] = React.useState(false);
 const display = value.from ? `${formatDate(value.from)}${value.to ? ` – ${formatDate(value.to)}` : ""}` : "Choose a date range";
 function select(date: string) { if (!value.from || value.to || date < value.from) onChange?.({ from: date }); else onChange?.({ from: value.from, to: date }); }
 return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button variant="outline" disabled={disabled} aria-label={label}><CalendarDays />{display}</Button></PopoverTrigger><PopoverContent size="auto" padding="none"><Calendar range={value} onSelect={select} /><div className="flex justify-end border-t border-outline p-2"><Button size="sm" disabled={!value.from || !value.to} onClick={() => setOpen(false)}>Done</Button></div></PopoverContent></Popover>;
}

export interface TimePickerProps { value?: string; onChange?: (value: string) => void; label?: string; disabled?: boolean }
export function TimePicker({ value = "09:00", onChange, label = "Time", disabled }: TimePickerProps) { return <Input type="time" aria-label={label} value={value} onChange={(event) => onChange?.(event.target.value)} disabled={disabled} className="w-auto" />; }

export interface DateTimePickerProps { value?: string; onChange?: (value: string) => void; label?: string; disabled?: boolean }
export function DateTimePicker({ value = "", onChange, label = "Date and time", disabled }: DateTimePickerProps) {
 const [date, time = "09:00"] = value.split("T");
 return <div data-slot="date-time-picker" className="flex flex-wrap items-center gap-2"><DatePicker value={date} onChange={(next) => onChange?.(`${next}T${time}`)} label={`${label} date`} disabled={disabled} /><TimePicker value={time} onChange={(next) => onChange?.(`${date || dateValue(new Date())}T${next}`)} label={`${label} time`} disabled={disabled} /><Clock3 aria-hidden className="typ-hint size-4" /></div>;
}

