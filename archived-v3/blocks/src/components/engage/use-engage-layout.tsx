import * as React from "react";
import type { EngageLayoutKind } from "./engage-types";

export const PHONE_MAX = 640;
export const TABLET_MAX = 1024;

export function layoutForWidth(width: number): EngageLayoutKind {
  return width < PHONE_MAX ? "phone" : width < TABLET_MAX ? "tablet" : "desktop";
}

const EngageLayoutContext = React.createContext<EngageLayoutKind>("desktop");

/** Layout kind chosen by the nearest `EngageShell` (or provider). Parts adapt to it. */
export function useEngageLayoutKind(): EngageLayoutKind {
  return React.useContext(EngageLayoutContext);
}

export function EngageLayoutProvider({ kind, children }: { kind: EngageLayoutKind; children: React.ReactNode }) {
  return <EngageLayoutContext.Provider value={kind}>{children}</EngageLayoutContext.Provider>;
}

/** Measures an element and returns phone/tablet/desktop from its own width (not the window's). */
export function useMeasuredLayout<T extends HTMLElement>(enabled: boolean, fallback: EngageLayoutKind = "desktop") {
  const ref = React.useRef<T>(null);
  const [kind, setKind] = React.useState<EngageLayoutKind>(fallback);
  React.useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    setKind(layoutForWidth(el.getBoundingClientRect().width));
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setKind(layoutForWidth(entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled]);
  return { ref, kind };
}
