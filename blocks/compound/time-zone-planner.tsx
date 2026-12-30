import * as React from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "../src/button";
import { IconButton } from "../src/icon-button";
import { cn } from "../src/utils";
import { bestStart, buildPlannerDay, clamp, clock, dialSlice, DIAL_SIZE, mod, PLANNER_DAY, PLANNER_MAX_DURATION, PLANNER_MIN_DURATION, PLANNER_STEP, polar, ringBounds, segmentsFor, snap, statusFor, turn, WEEKDAYS, type PlannerDay, type PlannerSegment, type PlannerStatus } from "../src/timezone";

export interface TimeZonePerson {
  id: string;
  name: string;
  city: string;
  /** IANA timezone, such as "Asia/Kolkata". */
  timeZone: string;
  workStart?: number;
  workEnd?: number;
}
export interface TimeZoneSlot {
  start: Date;
  end: Date;
  available: string[];
}
export interface TimeZonePlannerProps extends Omit<React.ComponentProps<"section">, "onChange" | "title"> {
  /** The first person supplies the dial's clock and your local date. */
  people?: TimeZonePerson[];
  date?: Date;
  defaultStart?: number;
  defaultDuration?: number;
  onChange?: (slot: TimeZoneSlot) => void;
  disabled?: boolean;
  title?: React.ReactNode;
}

export const DEFAULT_TIME_ZONE_PEOPLE: TimeZonePerson[] = [
  { id: "you", name: "You", city: "Paris", timeZone: "Europe/Paris" },
  { id: "lucas", name: "Lucas Moreau", city: "New York", timeZone: "America/New_York" },
  { id: "maya", name: "Maya Chen", city: "San Francisco", timeZone: "America/Los_Angeles" },
  { id: "priya", name: "Priya Nair", city: "Bengaluru", timeZone: "Asia/Kolkata" },
  { id: "aiko", name: "Aiko Tanaka", city: "Tokyo", timeZone: "Asia/Tokyo" },
];
type Grab = { mode: "move"; offset: number } | { mode: "start"; end: number } | { mode: "end" };
const statusLabels: Record<PlannerStatus, string> = { working: "Working", early: "Early", late: "Late", asleep: "Asleep" };
const statusText: Record<PlannerStatus, string> = { working: "typ-success", early: "typ-caption", late: "typ-caption", asleep: "typ-caption" };
const hours = Array.from({ length: 24 }, (_, hour) => hour);

/** A working-hours dial for finding a meeting across timezones. */
export function TimeZonePlanner({ people = DEFAULT_TIME_ZONE_PEOPLE, date, defaultStart = 16 * 60, defaultDuration = 60, onChange, disabled = false, title = "Find a time", className, ...props }: TimeZonePlannerProps) {
  const [day, setDay] = React.useState<PlannerDay | null>(null);
  const [slot, setSlot] = React.useState({ start: defaultStart, duration: defaultDuration });
  const [focus, setFocus] = React.useState<number | null>(null);
  const [hover, setHover] = React.useState<number | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const motion = React.useRef({ start: defaultStart, duration: defaultDuration });
  const svg = React.useRef<SVGSVGElement>(null);
  const grab = React.useRef<Grab | null>(null);
  const last = React.useRef(0);
  const velocity = React.useRef({ value: 0, time: 0 });
  const animation = React.useRef<number | undefined>(undefined);
  const start = React.useRef(defaultStart);
  const duration = React.useRef(defaultDuration);
  const latest = React.useRef({ people, day, onChange });
  latest.current = { people, day, onChange };
  const reduced = React.useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
  const clipId = React.useId();
  const zones = people.map((person) => person.timeZone).join("|");
  const time = date?.getTime();
  React.useEffect(() => {
    const update = () => {
      const now = new Date();
      setDay(buildPlannerDay(people, time === undefined ? now : new Date(time), now));
    };
    update();
    const timer = window.setInterval(update, 60000);
    return () => window.clearInterval(timer);
  }, [zones, time]);
  const segments = React.useMemo(() => day ? people.map((person, index) => segmentsFor(person, day.shifts[index])) : [], [day, people]);
  const statuses = day ? people.map((person, index) => statusFor(person, day.shifts[index] ?? 0, slot.start, slot.duration)) : [];
  const available = statuses.filter((status) => status === "working").length;
  const everyone = available === people.length && people.length > 0;
  const best = React.useMemo(() => day ? bestStart(people, day.shifts, slot.duration) : null, [day, people, slot.duration]);
  const atBest = best === slot.start;
  const length = slot.duration % 60 ? `${slot.duration >= 60 ? `${Math.floor(slot.duration / 60)} h ` : ""}${slot.duration % 60} min` : `${slot.duration / 60} h`;
  const stop = React.useCallback(() => { if (animation.current !== undefined) cancelAnimationFrame(animation.current); animation.current = undefined; }, []);
  React.useEffect(() => () => stop(), [stop]);
  React.useEffect(() => {
    motion.current = { start: mod(snap(start.current), PLANNER_DAY), duration: duration.current };
  });
  React.useEffect(() => {
    start.current = defaultStart;
    duration.current = defaultDuration;
    motion.current = { start: defaultStart, duration: defaultDuration };
    setSlot({ start: defaultStart, duration: defaultDuration });
  }, [defaultStart, defaultDuration]);
  const commit = React.useCallback((from: number, length: number) => {
    const current = latest.current;
    if (!current.day) return;
    const normalized = mod(from, PLANNER_DAY);
    current.onChange?.({ start: new Date(current.day.midnight + normalized * 60000), end: new Date(current.day.midnight + (normalized + length) * 60000), available: current.people.filter((person, index) => statusFor(person, current.day!.shifts[index] ?? 0, normalized, length) === "working").map((person) => person.id) });
  }, []);
  const settle = React.useCallback((target: number, carry = 0) => {
    stop();
    const from = start.current;
    const to = from + turn(from, snap(target)) + (reduced ? 0 : clamp(carry, -120, 120));
    if (reduced) { start.current = to; setSlot((current) => ({ ...current, start: mod(snap(to), PLANNER_DAY) })); commit(to, duration.current); return; }
    const began = performance.now();
    const draw = (now: number) => {
      const progress = clamp((now - began) / 320, 0, 1);
      const eased = 1 - (1 - progress) ** 3;
      start.current = from + (to - from) * eased;
      setSlot((current) => ({ ...current, start: mod(snap(start.current), PLANNER_DAY) }));
      if (progress < 1) animation.current = requestAnimationFrame(draw);
      else { animation.current = undefined; commit(to, duration.current); }
    };
    animation.current = requestAnimationFrame(draw);
  }, [commit, reduced, stop]);
  const pointAt = (x: number, y: number) => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect) return { minutes: 0, radius: 0 };
    const scale = DIAL_SIZE / rect.width;
    const dx = (x - rect.left) * scale - DIAL_SIZE / 2;
    const dy = (y - rect.top) * scale - DIAL_SIZE / 2;
    return { minutes: mod(Math.atan2(dx, -dy) / (Math.PI * 2) * PLANNER_DAY, PLANNER_DAY), radius: Math.hypot(dx, dy) };
  };
  const grabFor = (minutes: number, radius: number): Grab | null => {
    const reach = 13 / Math.max(radius, 60) * (PLANNER_DAY / (Math.PI * 2));
    const inside = Math.min(reach / 2, duration.current / 4);
    const fromStart = turn(start.current, minutes);
    const fromEnd = turn(start.current + duration.current, minutes);
    if (fromStart >= -reach && fromStart <= inside) return { mode: "start", end: start.current + duration.current };
    if (fromEnd >= -inside && fromEnd <= reach) return { mode: "end" };
    const into = mod(minutes - start.current, PLANNER_DAY);
    return into < duration.current ? { mode: "move", offset: into } : null;
  };
  const pointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (disabled || !day || grab.current || event.button !== 0) return;
    const { minutes, radius } = pointAt(event.clientX, event.clientY);
    if (radius < 49 || radius > 168) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    stop();
    last.current = minutes;
    velocity.current = { value: minutes, time: event.timeStamp };
    const next = grabFor(minutes, radius);
    if (next) grab.current = next;
    else { settle(minutes - duration.current / 2); grab.current = { mode: "move", offset: duration.current / 2 }; }
    setDragging(true);
    setHover(null);
  };
  const pointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const { minutes, radius } = pointAt(event.clientX, event.clientY);
    const active = grab.current;
    if (active) {
      stop();
      const pointer = last.current + turn(last.current, minutes);
      last.current = pointer;
      if (active.mode === "move") start.current = pointer - active.offset;
      else if (active.mode === "end") {
        const span = mod(pointer - start.current, PLANNER_DAY);
        duration.current = clamp(snap(span > (PLANNER_MAX_DURATION + PLANNER_DAY) / 2 ? PLANNER_MIN_DURATION : span), PLANNER_MIN_DURATION, PLANNER_MAX_DURATION);
      } else {
        const span = mod(active.end - pointer, PLANNER_DAY);
        duration.current = clamp(snap(span > (PLANNER_MAX_DURATION + PLANNER_DAY) / 2 ? PLANNER_MIN_DURATION : span), PLANNER_MIN_DURATION, PLANNER_MAX_DURATION);
        start.current = active.end - duration.current;
      }
      setSlot({ start: mod(snap(start.current), PLANNER_DAY), duration: duration.current });
      return;
    }
    if (event.pointerType !== "mouse") return;
    const onDial = radius >= 49 && radius <= 146;
    setHover(onDial ? minutes : null);
    setFocus(onDial ? ringAt(radius, people.length) : null);
  };
  const pointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    const active = grab.current;
    if (!active) return;
    grab.current = null;
    setDragging(false);
    if (svg.current?.hasPointerCapture(event.pointerId)) svg.current.releasePointerCapture(event.pointerId);
    if (active.mode !== "move" || event.type === "pointercancel") { commit(start.current, duration.current); return; }
    const elapsed = Math.max(1, event.timeStamp - velocity.current.time);
    const speed = turn(velocity.current.value, last.current) / elapsed;
    settle(start.current, elapsed < 100 ? speed * 140 : 0);
  };
  const resize = (change: number) => {
    if (disabled) return;
    stop();
    duration.current = clamp(duration.current + change, PLANNER_MIN_DURATION, PLANNER_MAX_DURATION);
    setSlot({ start: mod(snap(start.current), PLANNER_DAY), duration: duration.current });
    commit(start.current, duration.current);
  };
  const keyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (["-", "+", "="].includes(event.key)) { event.preventDefault(); resize(event.key === "-" ? -PLANNER_STEP : PLANNER_STEP); return; }
    const step = event.shiftKey ? 60 : PLANNER_STEP;
    const next = event.key === "ArrowLeft" || event.key === "ArrowDown" ? start.current - step : event.key === "ArrowRight" || event.key === "ArrowUp" ? start.current + step : event.key === "PageDown" ? start.current - 60 : event.key === "PageUp" ? start.current + 60 : event.key === "Home" ? 0 : event.key === "End" ? PLANNER_DAY - PLANNER_STEP : undefined;
    if (next === undefined) return;
    event.preventDefault();
    stop();
    start.current = next;
    setSlot((current) => ({ ...current, start: mod(snap(next), PLANNER_DAY) }));
    commit(next, duration.current);
  };
  const localRange = (index: number) => {
    const local = slot.start + (day?.shifts[index] ?? 0);
    const dayShift = Math.floor(local / PLANNER_DAY);
    return `${dayShift !== 0 && day ? `${WEEKDAYS[mod(day.weekday + dayShift, 7)]} ` : ""}${clock(local)}–${clock(local + slot.duration)}`;
  };
  const path = dialSlice(53, 140, motion.current.start, motion.current.start + motion.current.duration);
  const first = people[0];
  return <section data-slot="time-zone-planner" aria-label={typeof title === "string" ? title : "Time zone planner"} className={cn("@container w-full max-w-2xl select-none rounded-[10px] border border-outline bg-card p-4 @md:p-5", disabled && "opacity-60", className)} {...props}>
    <header className="flex items-center gap-3"><div className="min-w-0"><h3 className="typ-heading-5">{title}</h3><p className="typ-caption">{day ? day.label : " "} · {people.length} people</p></div><Button size="sm" variant="outline" className="ml-auto" disabled={disabled || best === null || atBest} onClick={() => best !== null && settle(best)}>{atBest ? "Best time" : "Find best time"}</Button></header>
      <div className="mt-4 grid grid-cols-1 items-center gap-4 @lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] @lg:gap-6">
      <div className="relative mx-auto aspect-square w-full max-w-[19rem]">
        <svg aria-hidden="true" className={cn("size-full touch-none overflow-visible", dragging ? "cursor-grabbing" : "cursor-grab")} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onLostPointerCapture={(event) => { if (grab.current) pointerUp(event); }} onPointerLeave={() => { setHover(null); setFocus(null); }} ref={svg} viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}>
          <defs><clipPath id={clipId}><path d={path} /></clipPath></defs>
          <g>{hours.map((hour) => hour % 3 === 0 ? <text key={hour} className="typ-planner-hour planner-hour" dominantBaseline="central" textAnchor="middle" {...point(polar(154, hour * 60))}>{String(hour).padStart(2, "0")}</text> : <line key={hour} className="stroke-outline" strokeWidth={1} {...line(polar(145, hour * 60), polar(149, hour * 60))} />)}</g>
          {day ? segments.map((ring, index) => <g key={people[index]?.id ?? index} className={cn("transition-opacity duration-150 motion-reduce:transition-none", focus !== null && focus !== index && "opacity-35")}><Ring segments={ring} index={index} count={people.length} shift={day.shifts[index] ?? 0} /><g clipPath={`url(#${clipId})`}><Ring segments={ring} index={index} count={people.length} shift={day.shifts[index] ?? 0} lit /></g></g>) : null}
          {day?.now !== null && day?.now !== undefined ? <g><line className="stroke-warning" strokeLinecap="round" strokeWidth={1.5} {...line(polar(51, day.now), polar(148, day.now))} /><circle className="fill-warning" {...point(polar(148, day.now))} r={2.5} /></g> : null}
          {hover !== null && !dragging ? <line className="stroke-ink/30" strokeWidth={1} {...line(polar(53, hover), polar(140, hover))} /> : null}
          <path d={path} className={cn("fill-ink/[0.04]", everyone ? "stroke-success" : "stroke-ink")} strokeLinejoin="round" strokeWidth={1.5} />
          {[motion.current.start, motion.current.start + motion.current.duration].map((minutes, index) => <circle key={index} className="fill-card stroke-ink" {...point(polar(140, minutes))} r={4.5} strokeWidth={1.5} />)}
        </svg>
        <div role="slider" tabIndex={disabled ? -1 : 0} aria-label="Meeting time" aria-valuemin={0} aria-valuemax={PLANNER_DAY - PLANNER_STEP} aria-valuenow={slot.start} aria-valuetext={`${clock(slot.start)} to ${clock(slot.start + slot.duration)} ${first?.city ?? ""} time, ${available} of ${people.length} in working hours`} className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" onKeyDown={keyboard}>
          <span className="typ-heading-3 tabular-nums">{clock(slot.start)}</span><span className="typ-caption mt-1 tabular-nums">to {clock(slot.start + slot.duration)}</span>
          <span aria-hidden="true" className="mt-2 flex gap-1">{people.map((person, index) => <span key={person.id} className={cn("size-1.5 rounded-full", statuses[index] === "working" ? "bg-success" : "bg-outline")} />)}</span>
        </div>
      </div>
      <ul className="flex min-w-0 flex-col">{people.map((person, index) => <li key={person.id} title={person.name} className={cn("flex items-center gap-3 border-b border-outline py-2 transition-opacity last:border-b-0 motion-reduce:transition-none", focus !== null && focus !== index && "opacity-45")} onPointerEnter={(event) => event.pointerType === "mouse" && setFocus(index)} onPointerLeave={() => setFocus(null)}>
        <RingGlyph index={index} count={people.length} /><div className="flex min-w-0 flex-1 flex-col"><span className="flex min-w-0 items-baseline gap-1.5"><span className="typ-body-bold truncate">{person.city}</span><span className="typ-micro shrink-0 tabular-nums">{index === 0 ? "You" : day?.shiftLabels[index]}</span></span><span className="typ-caption truncate">{person.name === "You" ? "Your clock" : person.name}</span></div>
        <div className="flex min-w-0 shrink-0 flex-col items-end"><span className="typ-body max-w-28 text-right break-words tabular-nums">{day ? localRange(index) : " "}</span><span className={statuses[index] ? statusText[statuses[index]] : "typ-caption"}>{statuses[index] ? statusLabels[statuses[index]] : " "}</span></div><span className="sr-only">{person.name}, {day ? localRange(index) : ""} {statuses[index] ? statusLabels[statuses[index]] : ""}</span>
      </li>)}</ul>
    </div>
    <footer className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-outline pt-3"><span className="typ-caption">{first?.city ?? "Your"} time</span><div role="group" aria-label="Meeting duration" className="flex items-center gap-1"><IconButton label="Shorter meeting" size="sm" variant="outline" disabled={disabled || slot.duration <= PLANNER_MIN_DURATION} onClick={() => resize(-PLANNER_STEP)}><Minus /></IconButton><span className="typ-body min-w-16 text-center tabular-nums">{length}</span><IconButton label="Longer meeting" size="sm" variant="outline" disabled={disabled || slot.duration >= PLANNER_MAX_DURATION} onClick={() => resize(PLANNER_STEP)}><Plus /></IconButton></div><span aria-live="polite" className={cn("ml-auto", everyone ? "typ-success" : "typ-caption")}><span className="typ-body-bold tabular-nums">{day ? available : "–"}</span> of {people.length} in working hours</span></footer>
  </section>;
}

function Ring({ segments, index, count, shift, lit = false }: { segments: PlannerSegment[]; index: number; count: number; shift: number; lit?: boolean }) {
  const { inner, outer } = ringBounds(index, count);
  const base = { work: "fill-success/15", night: "fill-elevation-3", off: "fill-elevation-2" };
  const active = { work: "fill-success", night: "fill-ink-muted/40", off: "fill-ink-muted/20" };
  return <>{segments.map((segment) => <path key={segment.from} d={dialSlice(inner, outer, segment.from, segment.to)} className={lit ? active[segment.kind] : base[segment.kind]} />)}{!lit && shift !== 0 ? <line className="stroke-ink-muted" strokeWidth={1.25} {...line(polar(inner, mod(-shift, PLANNER_DAY)), polar(outer, mod(-shift, PLANNER_DAY)))} /> : null}</>;
}
function RingGlyph({ index, count }: { index: number; count: number }) {
  return <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 16 16">{Array.from({ length: count }, (_, item) => <circle key={item} className={item === index ? "stroke-ink" : "stroke-outline"} cx={8} cy={8} fill="none" r={7 - item * 4.5 / Math.max(1, count - 1)} strokeWidth={item === index ? 1.5 : 1} />)}</svg>;
}
const point = ([x, y]: readonly [number, number]) => ({ x, y });
const line = ([x1, y1]: readonly [number, number], [x2, y2]: readonly [number, number]) => ({ x1, y1, x2, y2 });
function ringAt(radius: number, count: number) {
  for (let index = 0; index < count; index++) {
    const { inner, outer } = ringBounds(index, count);
    if (radius <= outer + 2 && radius >= inner - 2) return index;
  }
  return null;
}
function prefersReducedMotion() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
function subscribeToReducedMotion(onChange: () => void) { const media = window.matchMedia("(prefers-reduced-motion: reduce)"); media.addEventListener("change", onChange); return () => media.removeEventListener("change", onChange); }
