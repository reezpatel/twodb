import { FilePen, FilePlus2, FileX2 } from "lucide-react";
import type * as React from "react";
import { cn } from "./utils";

export interface ActivityDetail {
  id: string;
  /** What was touched. */
  title: string;
  kind: "added" | "changed" | "deleted";
  /** Such as "1 new part, 2 changed". */
  note?: string;
  onOpen?: () => void;
}
export interface ActivityEntry {
  id: string;
  /** A small face or icon, 24 px. */
  media: React.ReactNode;
  who: string;
  /** What was done, so that it reads on after `who`. */
  did: string;
  /** What its author said about it. */
  note?: string;
  /** Such as "for Asha Rao". */
  forWhom?: string;
  time: string;
  details?: ActivityDetail[];
  /** Taken back: it is struck through. */
  undone?: boolean;
  /** A button for the entry. With a mouse it shows when the entry is pointed at. */
  action?: React.ReactNode;
}
export interface ActivityGroup {
  /** Such as "Today". */
  label: string;
  entries: ActivityEntry[];
}

const kinds = { added: [FilePlus2, "Added", "typ-success"], changed: [FilePen, "Changed", "typ-hint"], deleted: [FileX2, "Deleted", "typ-danger"] } as const;

function Detail({ title, kind, note, onOpen }: ActivityDetail) {
  const [Icon, word, color] = kinds[kind];
  const inside = (
    <>
      <Icon aria-label={word} className={cn("mt-0.5 size-3.5 shrink-0", color)} />
      <span className="typ-caption flex min-w-0 flex-col">
        <span className="typ-body truncate">{title}</span>
        <span className="typ-caption">{note ? `${word}: ${note}` : word}</span>
      </span>
    </>
  );
  return (
    <li>
      {onOpen ? (
        <button type="button" onClick={onOpen} className="flex w-full gap-2 rounded-md px-2 py-1 text-left outline-none hover:bg-ink/[0.04] focus-visible:outline-2 focus-visible:outline-ion-deep">
          {inside}
        </button>
      ) : (
        <div className="flex gap-2 px-2 py-1">{inside}</div>
      )}
    </li>
  );
}

/** What was done, by day, on a line from the newest to the oldest. */
export function ActivityList({ label, groups }: { label: string; groups: ActivityGroup[] }) {
  return (
    <div data-slot="activity-list" role="group" aria-label={label} className="flex flex-col gap-5">
      {groups.map((group) => (
        <section key={group.label} aria-label={group.label} className="flex flex-col gap-2">
          <h3 className="typ-caption-strong uppercase tracking-wider">{group.label}</h3>
          <ol className="flex flex-col">
            {group.entries.map((e, i) => (
              <li key={e.id} data-slot="activity-entry" className="group relative flex gap-3 pb-5 last:pb-0">
                {i < group.entries.length - 1 ? <span aria-hidden className="absolute top-7 bottom-1 left-3 w-px bg-outline" /> : null}
                <span aria-hidden className="relative flex size-6 shrink-0 items-center justify-center">
                  {e.media}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="typ-body leading-[22px] [overflow-wrap:anywhere]">
                    <span className="typ-body-bold">{e.who}</span> <span className={cn(e.undone && "line-through")}>{e.did}</span>
                  </p>
                  {e.note ? <p className="typ-body [overflow-wrap:anywhere]">{e.note}</p> : null}
                  <div className="flex min-h-7 items-center justify-between gap-2">
                    <span className="typ-caption min-w-0 [overflow-wrap:anywhere]">{[e.time, e.forWhom, e.undone ? "undone" : ""].filter(Boolean).join(" · ")}</span>
                    {e.action ? <span className="typ-caption shrink-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0">{e.action}</span> : null}
                  </div>
                  {e.details?.length ? (
                    <ul className="-mx-2 flex flex-col">
                      {e.details.map((d) => (
                        <Detail key={d.id} {...d} />
                      ))}
                    </ul>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
