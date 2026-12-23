/**
 * Coalesces streaming text deltas and flushes them once per animation frame, so a fast stream produces one React
 * render per frame instead of one per token (which re-parsed markdown and re-laid-out open sections on every delta).
 */
export interface DeltaBatcher<K extends string> {
  push(key: K, text: string): void;
  /** Flush synchronously (before a state change that must see all text, e.g. message_done). */
  flushNow(): void;
  /** Drop buffered text without flushing (run restarted / session switched). */
  clear(): void;
  pending(): boolean;
}

export function createDeltaBatcher<K extends string>(
  onFlush: (batch: Partial<Record<K, string>>) => void,
  schedule: (cb: () => void) => unknown = (cb) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : setTimeout(cb, 16)),
  cancel: (handle: unknown) => void = (h) =>
    typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(h as number) : clearTimeout(h as ReturnType<typeof setTimeout>),
): DeltaBatcher<K> {
  let buf: Partial<Record<K, string>> = {};
  let handle: unknown = null;
  let dirty = false;

  const run = () => {
    handle = null;
    if (!dirty) return;
    const out = buf;
    buf = {};
    dirty = false;
    onFlush(out);
  };

  return {
    push(key, text) {
      if (!text) return;
      buf[key] = (buf[key] ?? "") + text;
      dirty = true;
      if (handle === null) handle = schedule(run);
    },
    flushNow() {
      if (handle !== null) {
        cancel(handle);
        handle = null;
      }
      run();
    },
    clear() {
      if (handle !== null) {
        cancel(handle);
        handle = null;
      }
      buf = {};
      dirty = false;
    },
    pending: () => dirty,
  };
}
