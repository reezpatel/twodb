import type * as React from "react";
import { useLargeViewport } from "./use-large-viewport";
import { cn } from "./utils";

export interface PanesProps {
  /** At the very left of a wide window. */
  rail: React.ReactNode;
  /** Without it, the main part has all the room. */
  list?: React.ReactNode;
  main?: React.ReactNode;
  /** Beside the main part. In a window that is not very wide, it takes the place of the list. */
  side?: React.ReactNode;
  /** The one that a phone shows. The others keep their place meanwhile. */
  on: "list" | "main" | "side";
  /** Below, on a phone. */
  bar?: React.ReactNode;
}

/** A list, what is opened from it, and something beside that. On a phone one after the other. */
export function Panes({ rail, list, main, side, on, bar }: PanesProps) {
  const large = useLargeViewport();
  const pane = (name: PanesProps["on"], look: string, children: React.ReactNode) => (
    <div key={name} data-slot="pane" data-pane={name} inert={!large && on !== name} className={cn("min-h-0 min-w-0 flex-col", large ? look : on === name ? "flex flex-1" : "hidden")}>
      {children}
    </div>
  );
  return (
    <div data-slot="panes" className="flex h-dvh min-h-0 flex-col bg-paper text-ink">
      <div className="flex min-h-0 flex-1">
        {large ? rail : null}
        <main className="flex min-h-0 min-w-0 flex-1">
          {list === undefined ? null : pane("list", cn("w-[20rem] shrink-0 border-r border-outline xl:w-[22rem]", side ? "hidden xl:flex" : "flex"), list)}
          {main !== undefined ? pane("main", "flex flex-1", main) : null}
          {side ? pane("side", "flex w-[clamp(22rem,34%,30rem)] shrink-0 border-l border-outline", side) : null}
        </main>
      </div>
      {large ? null : bar}
    </div>
  );
}
