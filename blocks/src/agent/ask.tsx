import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "../utils";

/** Takes the place of the input while somebody has to answer. Only what is between the title and the buttons scrolls. For one question after the other, give each its own `title`. */
export function AskCard({ title, children, actions, onSubmit }: { title: React.ReactNode; children: React.ReactNode; actions: React.ReactNode; onSubmit: () => void }) {
  const id = React.useId();
  const body = React.useRef<HTMLDivElement>(null);
  // The next question begins at its start.
  React.useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [title]);
  return (
    <form
      data-slot="ask-card"
      aria-labelledby={id}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return;
        e.preventDefault();
        onSubmit();
      }}
      className="typ-body flex max-h-[60dvh] min-h-0 flex-col rounded-[14px] border border-warning/60 bg-elevation-4 "
    >
      <h2 id={id} className="typ-body-bold shrink-0 px-4 pt-3 ">
        {title}
      </h2>
      <div ref={body} data-slot="ask-card-body" className="flex max-h-[min(40dvh,22rem)] min-h-0 min-w-0 flex-col gap-5 overflow-x-hidden overflow-y-auto px-4 py-3">{children}</div>
      <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-outline px-3 py-2">{actions}</footer>
    </form>
  );
}

export interface OptionListProps {
  /** What is asked. */
  label: React.ReactNode;
  options: readonly { value: string; name: string }[];
  chosen: readonly string[];
  multiple?: boolean;
  disabled?: boolean;
  onChoose: (value: string) => void;
  /** Below the options, such as a field for own text. */
  children?: React.ReactNode;
  problem?: string;
}
/** A question with answers to choose from. */
export function OptionList({ label, options, chosen, multiple = false, disabled = false, onChoose, children, problem }: OptionListProps) {
  return (
    <fieldset disabled={disabled} data-slot="option-list" className="flex min-w-0 flex-col gap-2 disabled:opacity-45">
      <legend className="typ-body mb-2 [overflow-wrap:anywhere]">{label}</legend>
      {options.map((o) => {
        const on = chosen.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            role={multiple ? "checkbox" : "radio"}
            aria-checked={on}
            onClick={() => onChoose(o.value)}
            className={cn("typ-body flex min-h-9 w-full items-center gap-2.5 rounded-md border px-3 py-1.5 text-left outline-none hover:bg-ink/[0.05] focus-visible:outline-2 focus-visible:outline-ion-deep", on ? "border-ion-deep bg-ion-deep/10" : "border-outline")}
          >
            <span aria-hidden className={cn("flex size-4 shrink-0 items-center justify-center border", multiple ? "rounded-[4px]" : "rounded-full", on ? "border-ion-deep bg-ion-deep typ-inverse" : "border-ink-muted")}>
              {on ? <Check className="size-3" /> : null}
            </span>
            <span role="presentation" className="min-w-0 [overflow-wrap:anywhere]">{o.name}</span>
          </button>
        );
      })}
      {children}
      {problem ? (
        <p role="alert" className="typ-danger  ">
          {problem}
        </p>
      ) : null}
    </fieldset>
  );
}
