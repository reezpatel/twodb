import * as React from "react";
import { CardHatch } from "../src/card";
import { cn } from "../src/utils";

export interface ItemCardProps {
  /** A `Tile` or an `Avatar`. */
  media?: React.ReactNode;
  title: string;
  /** Opened by pressing the card anywhere. */
  href: string;
  /** Opens it inside the app. A new tab still works with `href`. */
  onOpen?: () => void;
  description?: React.ReactNode;
  /** At the end of the first line, such as its state. */
  badge?: React.ReactNode;
  /** With a striped band at the top, as `Card` has it. */
  hatched?: boolean;
  children?: React.ReactNode;
  /** Always at the bottom, also if others in the row are taller. */
  footer?: React.ReactNode;
}

/** One of many things in a `Grid`, which opens. Buttons go into `ItemCardAction`. */
export function ItemCard({ media, title, href, onOpen, description, badge, hatched = false, children, footer }: ItemCardProps) {
  return (
    <article data-slot="item-card" className={cn("relative flex min-w-0 flex-col gap-4 rounded-[10px] border border-outline p-4 transition-colors focus-within:border-ion-deep hover:border-outline-strong", hatched ? "bg-elevation-1" : "bg-card")}>
      {hatched ? <CardHatch className="-mx-4 -mt-4 rounded-t-[9px]" /> : null}
      <div className="flex min-w-0 items-center gap-3">
        {media}
        <div className="min-w-0 flex-1">
          <h3 className="typ-base-strong truncate leading-5">
            <a
              href={href}
              title={title}
              onClick={(e) => {
                if (!onOpen || e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                onOpen();
              }}
              className="block truncate outline-none after:absolute after:inset-0 after:rounded-[10px] focus-visible:after:outline-2 focus-visible:after:outline-ion-deep"
            >
              {title}
            </a>
          </h3>
          {description ? <p className="typ-hint truncate leading-5">{description}</p> : null}
        </div>
        {badge ? <span role="presentation" className="shrink-0 self-start">{badge}</span> : null}
      </div>
      {children}
      {footer ? <div className="typ-caption mt-auto flex flex-wrap justify-between gap-x-3 gap-y-1 border-t border-outline pt-3 tabular-nums">{footer}</div> : null}
    </article>
  );
}

/** Buttons in an `ItemCard`, which do something else than opening it. */
export const ItemCardAction = ({ children }: { children: React.ReactNode }) => <div className="relative z-10 flex flex-wrap gap-2">{children}</div>;
