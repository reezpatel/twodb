import * as React from "react";
import { ChevronRight } from "lucide-react";

export interface DisclosureProps {
  label: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

/** Hides what few people need behind one line. */
function Disclosure({ label, defaultOpen = false, children }: DisclosureProps) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div data-slot="disclosure">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 rounded-sm font-sans text-[13px] text-ink-muted outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep"
      >
        <ChevronRight className={open ? "size-3.5 rotate-90" : "size-3.5"} /> {label}
      </button>
      {open ? <div className="mt-3 flex flex-col gap-3">{children}</div> : null}
    </div>
  );
}

export { Disclosure };
