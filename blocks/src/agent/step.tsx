import * as React from "react";
import { Bot, Brain, Check, ChevronRight, Circle, CircleDot, FilePen, FileText, FolderInput, Globe, Loader2, Search, SquareTerminal, Trash2, Wrench, X } from "lucide-react";
import { cn } from "../utils";

const SIGNS = { read: FileText, edit: FilePen, delete: Trash2, move: FolderInput, search: Search, execute: SquareTerminal, think: Brain, fetch: Globe, agent: Bot, other: Wrench };
export type StepKind = keyof typeof SIGNS;

export interface StepProps {
  /** Chooses the sign. */
  kind: StepKind;
  title: React.ReactNode;
  state: "pending" | "running" | "done" | "failed";
  /** At the end of the line, such as how many lines were changed. */
  meta?: React.ReactNode;
  /** Shown when it is opened. */
  children?: React.ReactNode;
  defaultOpen?: boolean;
}

/** One thing that an agent did, in one line that can be opened. */
export function Step({ kind, title, state, meta, children, defaultOpen = false }: StepProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  const Sign = SIGNS[kind] ?? Wrench;
  const words = { pending: "Not started", running: "Running", done: "Done", failed: "Failed" }[state];
  const line = (
    <>
      <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5" title={words}>
        {state === "running" ? <Loader2 aria-label={words} className="motion-safe:animate-spin" /> : state === "failed" ? <X aria-label={words} className="text-destructive" /> : <Sign aria-hidden />}
      </span>
      <span className={cn("min-w-0 flex-1 truncate text-left", state === "failed" && "text-destructive")}>{title}</span>
      {meta ? <span className="shrink-0 text-xs tabular-nums">{meta}</span> : null}
    </>
  );
  const look = "flex min-h-7 w-full min-w-0 items-center gap-2 rounded-sm px-1.5 font-sans text-[13px] text-ink-muted";
  return (
    <div data-slot="step" data-state={state} className="-mx-1.5 min-w-0">
      {children ? (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(look, "outline-none hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep")}>
          {line}
          <ChevronRight aria-hidden className={cn("size-3.5 shrink-0", open && "rotate-90")} />
        </button>
      ) : (
        <div className={look}>{line}</div>
      )}
      {open && children ? <div className="mt-1 mb-2 ml-7 flex min-w-0 flex-col gap-2">{children}</div> : null}
    </div>
  );
}

export interface OutputProps {
  children: string;
  /** Such as `Output`. */
  label: string;
  /** It stays at its end while more is added. */
  follow?: boolean;
  tone?: "normal" | "muted";
}
/** What a program has written, or what it was given. */
export function Output({ children, label, follow = false, tone = "normal" }: OutputProps) {
  const box = React.useRef<HTMLPreElement>(null);
  const atEnd = React.useRef(true);
  React.useLayoutEffect(() => {
    if (follow && atEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [children, follow]);
  return (
    <pre
      ref={box}
      tabIndex={0}
      role="region"
      aria-label={label}
      data-slot="output"
      onScroll={(e) => (atEnd.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 30)}
      className={cn("max-h-72 overflow-auto rounded-sm border border-outline bg-elevation-3 p-2.5 font-mono text-xs leading-5 whitespace-pre-wrap outline-none [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ion-deep", tone === "muted" ? "text-ink-muted" : "text-ink")}
    >
      {children}
    </pre>
  );
}

export interface DiffViewProps {
  /** Such as `src/main.rs`. */
  name: React.ReactNode;
  lines: readonly { kind: "same" | "added" | "removed" | "gap"; text: string; before?: number; after?: number }[];
  actions?: React.ReactNode;
  /** `page` is as long as it needs to be. */
  height?: "limited" | "page";
}
const TONES = { same: "", added: "bg-success/10", removed: "bg-destructive/8", gap: "bg-ink/[0.04] text-ink-muted" };
const MARKS = { same: " ", added: "+", removed: "-", gap: "⋯" };
/** The changed lines of a file. */
export function DiffView({ name, lines, actions, height = "limited" }: DiffViewProps) {
  return (
    <section data-slot="diff-view" className="min-w-0 overflow-hidden rounded-sm border border-outline bg-elevation-3">
      <header className="flex min-h-8 items-center gap-2 border-b border-outline px-2.5 font-mono text-xs text-ink">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {actions}
      </header>
      <div tabIndex={0} role="region" aria-label="Changed lines" className={cn("overflow-auto outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]", height === "limited" && "max-h-96")}>
        <table className="w-full border-collapse font-mono text-xs leading-5">
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className={TONES[l.kind]}>
                <td className={cn("w-px px-2 text-right tabular-nums select-none", l.kind === "same" || l.kind === "gap" ? "text-ink-muted" : "text-ink/80")}>{l.after ?? l.before ?? ""}</td>
                <td className="w-px pr-1 select-none">
                  <span aria-hidden>{MARKS[l.kind]}</span>
                  {l.kind === "added" || l.kind === "removed" ? <span className="sr-only">{l.kind}</span> : null}
                </td>
                <td className="pr-3 whitespace-pre">{l.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
/** How many lines a change has. */
export function LineCount({ added, removed }: { added: number; removed: number }) {
  return (
    <span data-slot="line-count" className="font-mono text-xs tabular-nums">
      <span className="text-success">+{added}</span> <span className="text-destructive">−{removed}</span>
    </span>
  );
}

export interface PlanStepsProps {
  steps: readonly { text: string; state: string }[];
}
/** What an agent wants to do, and how far it is. */
export function PlanSteps({ steps }: PlanStepsProps) {
  return (
    <ol data-slot="plan-steps" className="flex flex-col gap-1 font-sans text-[13px] leading-5">
      {steps.map((s, i) => {
        const [Sign, word] = s.state === "completed" ? [Check, "Done"] : s.state === "in_progress" ? [CircleDot, "In progress"] : [Circle, "Not started"];
        return (
          <li key={i} className={cn("flex items-start gap-2", s.state === "in_progress" ? "font-medium text-ink" : "text-ink-muted")}>
            <Sign aria-label={word} role="img" className="mt-[3px] size-3.5 shrink-0" />
            <span className={cn("min-w-0 [overflow-wrap:anywhere]", s.state === "completed" && "line-through")}>{s.text}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A quiet line between the messages, such as why a turn ended. */
export function LogNote({ children, tone = "normal", actions }: { children: React.ReactNode; tone?: "normal" | "warning" | "danger"; actions?: React.ReactNode }) {
  return (
    <div data-slot="log-note" className={cn("flex min-w-0 items-center gap-3 font-sans text-xs", { normal: "text-ink-muted", warning: "text-warning", danger: "text-destructive" }[tone])}>
      <span aria-hidden className="h-px w-4 shrink-0 bg-current opacity-40" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
      {actions}
      <span aria-hidden className="h-px min-w-4 flex-1 bg-current opacity-40" />
    </div>
  );
}
