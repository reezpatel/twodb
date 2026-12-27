import * as React from "react";
import { Check, Paperclip, TriangleAlert } from "lucide-react";
import { Avatar } from "../avatar";
import { Tag } from "../colors";
import { cn } from "../utils";

/** Text in a cell or a card. */
export const TextValue = ({ children, tone = "normal" }: { children: React.ReactNode; tone?: "normal" | "quiet" | "number" }) => (
  <span className={cn("truncate leading-5", tone === "quiet" && "typ-hint", tone === "number" && "tabular-nums")}>{children}</span>
);
/** A box in a cell. One press changes it, which the cell does. */
export function CheckValue({ checked }: { checked: boolean }) {
  return (
    <span data-toggle="" role="img" aria-label={checked ? "Checked" : "Not checked"} className={cn("flex size-[18px] shrink-0 items-center justify-center rounded-[4px] border", checked ? "border-ink bg-ink typ-inverse" : "border-stone-hatch bg-paper")}>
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
      <span role="presentation" key={i} className="flex min-w-0 items-center gap-1.5">
        <Avatar aria-hidden size="xs" name={n} />
        <span role="presentation" className="truncate leading-5">{n}</span>
      </span>
    ))}
  </span>
);
/** `address` has to be one that is safe to open. */
export const LinkValue = ({ address }: { address: string }) => (
  <a href={address} target="_blank" rel="noopener noreferrer" tabIndex={-1} className="truncate leading-5 typ-body underline decoration-outline underline-offset-2 outline-none hover:decoration-ink">
    {address.replace(/^(https?:\/\/(www\.)?|mailto:|tel:)/, "").replace(/\/$/, "")}
  </a>
);
/** Why there is no value. It never looks like an empty cell. */
export const ProblemValue = ({ children, wrap }: { children: string; wrap?: boolean }) => (
  <span data-problem="" title={children} className="flex min-w-0 items-center gap-1.5 typ-danger">
    <TriangleAlert role="img" aria-label="Problem" className="size-3.5 shrink-0" />
    <span className={cn("leading-5", wrap ? "[overflow-wrap:anywhere]" : "truncate")}>{children}</span>
  </span>
);
export interface RowValue {
  id: string;
  title: string;
  /** Its address. Without it, it is only text. */
  href?: string;
}
/** Rows of a database, each a link to it. `onOpen` instead of following the address. */
export const RowValues = ({ rows, wrap, onOpen }: { rows: readonly RowValue[]; wrap?: boolean; onOpen?: (id: string, newTab: boolean) => void }) => (
  <span className={cn("flex min-w-0 gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
    {rows.map((r) => {
      const look = "typ-hint h-5 max-w-56 min-w-0 truncate rounded-[4px] bg-ink/[0.07] px-1.5 leading-5";
      return r.href ? (
        <a
          key={r.id} href={r.href} tabIndex={wrap ? undefined : -1}
          className={cn(look, "typ-body underline decoration-ink/30 underline-offset-2 outline-none hover:bg-ink/[0.12] focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]", wrap && "pointer-coarse:h-7 pointer-coarse:leading-7")}
          onClick={(e) => {
            if (!onOpen) return;
            e.preventDefault();
            e.stopPropagation();
            onOpen(r.id, e.ctrlKey || e.metaKey || e.shiftKey);
          }}
        >
          {r.title}
        </a>
      ) : <span key={r.id} className={look}>{r.title}</span>;
    })}
  </span>
);
export const FileValues = ({ names, wrap }: { names: readonly string[]; wrap?: boolean }) => (
  <span className={cn("flex min-w-0 gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
    {names.map((n, i) => (
      <span key={i} className="typ-caption flex h-5 min-w-0 max-w-40 items-center gap-1 rounded-[4px] bg-ink/[0.07] px-1.5 ">
        <Paperclip aria-hidden className="size-3 shrink-0" />
        <span role="presentation" className="truncate leading-4">{n}</span>
      </span>
    ))}
  </span>
);
