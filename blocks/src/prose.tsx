import type * as React from "react";

/** Text somebody or a model wrote, with its line breaks. */
function Prose({ children, tone = "normal" }: { children: React.ReactNode; tone?: "normal" | "quiet" }) {
  return (
    <div data-slot="prose" className={`font-sans whitespace-pre-wrap [overflow-wrap:anywhere] ${tone === "quiet" ? "text-[13px] leading-5 text-ink-muted" : "text-sm leading-6 text-ink"}`}>
      {children}
    </div>
  );
}

export { Prose };
