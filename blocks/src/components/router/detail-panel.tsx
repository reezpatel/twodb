import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

/** Label-left / value-right row. */
function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 py-2">
      <span className="text-[12px] font-semibold tracking-wide text-ink-muted uppercase">{label}</span>
      <span className="min-w-0 text-right text-[13px] break-all text-ink">{value}</span>
    </div>
  );
}

const sectionVariants = cva("", {
  variants: { layout: { flow: "mt-4", fill: "mt-4 flex min-h-0 flex-1 flex-col" } },
  defaultVariants: { layout: "flow" },
});

export interface DetailSectionProps extends VariantProps<typeof sectionVariants> {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}

/** Titled block inside a side panel; `layout="fill"` takes the remaining height. */
function DetailSection({ title, action, layout, children }: DetailSectionProps) {
  return (
    <div className={sectionVariants({ layout })}>
      <div className="flex shrink-0 items-center justify-between px-4">
        <p className="text-[12px] font-semibold tracking-wide text-ink-muted uppercase">{title}</p>
        {action}
      </div>
      <div className="mt-1.5 flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

const noteVariants = cva("flex items-start gap-1.5 px-4 text-[12px]", { variants: { tone: { success: "text-success", danger: "text-destructive" } } });

/** Inline success/failure line under a header (e.g. test result). */
function DetailNote({ tone, icon, children }: { tone: "success" | "danger"; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className={noteVariants({ tone })}>
      {icon}
      <span className="break-all">{children}</span>
    </p>
  );
}

/** Pinned footer strip for panel actions. */
function DetailFooter({ children }: { children: React.ReactNode }) {
  return <div className="flex shrink-0 items-center justify-between gap-2 border-t border-outline bg-paper px-4 py-3">{children}</div>;
}

export { DetailRow, DetailSection, DetailNote, DetailFooter };
