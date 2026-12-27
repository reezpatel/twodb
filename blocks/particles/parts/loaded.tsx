import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Text } from "../../src";

/** Something from the server: there, failed, or still on its way. */
export interface Read<T> {
  data?: T;
  error?: string;
}

/** Shows data once it is there. */
export function Loaded<T>({ of, children }: { of: Read<T>; children: (data: T) => ReactNode }) {
  if (of.data !== undefined) return <>{children(of.data)}</>;
  if (of.error)
    return (
      <Alert tone="danger" icon action={{ label: "Try again", onClick: () => {} }}>
        {of.error}
      </Alert>
    );
  return <Text variant="muted">Loading…</Text>;
}

/** Stands for a call to the server: busy for a moment, then done. */
export function useMockCall(done?: () => void) {
  const [busy, setBusy] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const run = () => {
    setBusy(true);
    timer.current = window.setTimeout(() => {
      setBusy(false);
      done?.();
    }, 700);
  };
  return { busy, run };
}
