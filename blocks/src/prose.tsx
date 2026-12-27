import type * as React from "react";

/** Text somebody or a model wrote, with its line breaks. */
function Prose({ children, tone = "normal" }: { children: React.ReactNode; tone?: "normal" | "quiet" }) {
  return (
    <div data-slot="prose" className={`font-sans whitespace-pre-wrap [overflow-wrap:anywhere] ${tone === "quiet" ? "typ-body-muted  leading-5 " : "typ-body  leading-6 "}`}>
      {children}
    </div>
  );
}

export { Prose };
