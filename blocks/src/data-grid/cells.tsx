import * as React from "react";
import { Check, Paperclip } from "lucide-react";
import { Avatar } from "../avatar";
import { Tag } from "../colors";
import { cn } from "../utils";

/** Text in a cell or a card. */
export const TextValue = ({ children, tone = "normal" }: { children: React.ReactNode; tone?: "normal" | "quiet" | "number" }) => (
  <span className={cn("truncate leading-5", tone === "quiet" && "text-ink-muted", tone === "number" && "tabular-nums")}>{children}</span>
);
/** A box in a cell. One press changes it, which the cell does. */
export function CheckValue({ checked }: { checked: boolean }) {
  return (
    <span data-toggle="" role="img" aria-label={checked ? "Checked" : "Not checked"} className={cn("flex size-[18px] shrink-0 items-center justify-center rounded-[4px] border", checked ? "border-ink bg-ink text-paper" : "border-stone-hatch bg-paper")}>
      {checked ? <Check aria-hidden className="size-3.5" strokeWidth={3} /> : null}
    </span>
  );
}
export interface TagValue {
  id: string;
  name: string;
  color?: string;
}
export const TagValues = ({ tags, wrap }: { tags: readonly TagValue[]; wrap?: boolean }) => (
  <span className={cn("flex min-w-0 gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>{tags.map((t) => <Tag key={t.id} color={t.color}>{t.name}</Tag>)}</span>
);
export const PeopleValues = ({ names, wrap }: { names: readonly string[]; wrap?: boolean }) => (
  <span className={cn("flex min-w-0 gap-x-3 gap-y-1", wrap ? "flex-wrap" : "overflow-hidden")}>
    {names.map((n, i) => (
      <span key={i} className="flex min-w-0 items-center gap-1.5">
        <Avatar aria-hidden size="xs" name={n} />
        <span className="truncate leading-5">{n}</span>
      </span>
    ))}
  </span>
);
/** `address` has to be one that is safe to open. */
export const LinkValue = ({ address }: { address: string }) => (
  <a href={address} target="_blank" rel="noopener noreferrer" tabIndex={-1} className="truncate leading-5 text-ink underline decoration-outline underline-offset-2 outline-none hover:decoration-ink">
    {address.replace(/^(https?:\/\/(www\.)?|mailto:|tel:)/, "").replace(/\/$/, "")}
  </a>
);
export const FileValues = ({ names, wrap }: { names: readonly string[]; wrap?: boolean }) => (
  <span className={cn("flex min-w-0 gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
    {names.map((n, i) => (
      <span key={i} className="flex h-5 min-w-0 max-w-40 items-center gap-1 rounded-[4px] bg-ink/[0.07] px-1.5 text-[11px]">
        <Paperclip aria-hidden className="size-3 shrink-0" />
        <span className="truncate leading-4">{n}</span>
      </span>
    ))}
  </span>
);
