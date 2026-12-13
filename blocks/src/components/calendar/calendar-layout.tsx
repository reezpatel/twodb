import * as React from "react";
import { cn } from "../../lib/utils";
import { Alert } from "../design-elements/atoms/alert/alert";
import { Field } from "../ui/field/field";
import { Input } from "../design-elements/atoms/input/input";

export interface CalendarLayoutProps {
  sidebar: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  error?: React.ReactNode;
  /** `YYYY-MM`. When provided with onMonthChange a month picker is shown. */
  month?: string;
  onMonthChange?: (month: string) => void;
  children: React.ReactNode;
  className?: string;
}

/** Calendar page frame: sidebar, header, error banner, month picker, content. */
function CalendarLayout({ sidebar, title, subtitle, actions, error, month, onMonthChange, children, className }: CalendarLayoutProps) {
  return (
    <div data-slot="calendar-layout" className={cn("flex h-full min-h-0 w-full bg-paper text-ink max-md:flex-col", className)}>
      {sidebar}
      <main className="min-w-0 flex-1 overflow-y-auto p-8 max-md:p-4">
        <header className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-sans text-[19px] font-semibold">{title}</h2>
            {subtitle ? <p className="text-[14px] text-ink-muted">{subtitle}</p> : null}
          </div>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
        {error ? <Alert tone="danger" className="mb-4">{error}</Alert> : null}
        {month !== undefined && onMonthChange ? (
          <Field label="Month" className="mb-4 max-w-48">
            <Input type="month" required value={month} onChange={(e) => e.target.value && onMonthChange(e.target.value)} />
          </Field>
        ) : null}
        {children}
      </main>
    </div>
  );
}

export { CalendarLayout };
