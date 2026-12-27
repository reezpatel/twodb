import type * as React from "react";

/** What is known about one thing, for a narrow place: each name is above its value, so long values have room. */
export function Facts({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <dl aria-label={label} data-slot="facts" className="divide-y divide-outline rounded-[10px] border border-outline bg-card px-4 py-1">
      {children}
    </dl>
  );
}
export function Fact({ name, font = "sans", children }: { name: string; /** `mono` for addresses and ids. */ font?: "sans" | "mono"; children: React.ReactNode }) {
  return (
    <div data-slot="fact" className="grid gap-0.5 py-2.5">
      <dt className="typ-caption">{name}</dt>
      <dd className={font === "mono" ? "typ-code leading-5 [overflow-wrap:anywhere]" : "typ-body leading-5 [overflow-wrap:anywhere]"}>{children}</dd>
    </div>
  );
}
