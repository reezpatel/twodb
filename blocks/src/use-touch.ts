import * as React from "react";

const QUERY = "(hover: none) and (pointer: coarse)";

/** Whether the screen is used with a finger, so there is probably no real keyboard. */
export function useTouch(): boolean {
  return React.useSyncExternalStore(
    (changed) => {
      const m = window.matchMedia(QUERY);
      m.addEventListener("change", changed);
      return () => m.removeEventListener("change", changed);
    },
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}
