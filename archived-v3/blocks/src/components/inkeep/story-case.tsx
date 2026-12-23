import type { ReactNode } from "react";
import { Text } from "../ui/text/text";

/** Compact labeled example for consolidated product galleries. */
export function InkeepStoryCase({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-2">
      <Text variant="caption">{title}</Text>
      <div className="min-w-0 overflow-auto border border-outline bg-paper">{children}</div>
    </section>
  );
}

export function InkeepStoryGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-8 bg-paper p-6 font-sans text-ink">{children}</div>;
}
