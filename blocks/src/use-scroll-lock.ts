import * as React from "react";

let activeLocks = 0;
let previousOverflow = "";

/**
 * Locks document scrolling while at least one overlay is mounted.
 * The original inline value is restored only after the last overlay leaves.
 */
export function useScrollLock(active: boolean) {
  React.useLayoutEffect(() => {
    if (!active) return;

    if (activeLocks === 0) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    activeLocks += 1;

    return () => {
      activeLocks = Math.max(0, activeLocks - 1);
      if (activeLocks === 0) document.body.style.overflow = previousOverflow;
    };
  }, [active]);
}

