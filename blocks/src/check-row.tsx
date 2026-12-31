import type * as React from "react";
import { Checkbox } from "./checkbox";

/** Short things that can be ticked. */
export function CheckRows({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ul aria-label={label} data-slot="check-rows" className="flex flex-col">
      {children}
    </ul>
  );
}
export interface CheckRowProps {
  /** What the box is called. */
  label: string;
  done: boolean;
  onDone: (done: boolean) => void;
  disabled?: boolean;
  /** The completion control size. Defaults to the regular checkbox. */
  size?: "sm" | "md" | "lg";
  /** The text, or a field with it. */
  children: React.ReactNode;
  actions?: React.ReactNode;
  /** Pressing it anywhere ticks it. */
  whole?: boolean;
}
export function CheckRow({ label, done, onDone, disabled, size = "md", children, actions, whole }: CheckRowProps) {
  // In a form, the box also presses a hidden field of its own.
  const press = (e: React.MouseEvent) => (e.target as HTMLElement).closest("button, input") || onDone(!done);
  return (
    <li data-slot="check-row" onClick={whole && !disabled ? press : undefined} className="flex min-h-9 items-center gap-2.5 rounded-sm px-1 hover:bg-ink/[0.04]">
      <Checkbox aria-label={label} checked={done} disabled={disabled} size={size} onCheckedChange={(on) => onDone(on === true)} />
      <div className="min-w-0 flex-1">{children}</div>
      {actions}
    </li>
  );
}
