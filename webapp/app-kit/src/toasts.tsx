import { Toaster, type ToastData, type ToastTone } from "@twodb/blocks";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

interface Options {
  tone?: ToastTone;
  /** `undoes: false` for one that is not for the key that undoes, such as "Open". */
  action?: { label: string; run: () => void; undoes?: boolean };
  /** How long it is shown, in milliseconds. */
  for?: number;
}
interface Toasts {
  /** Gives a function that takes the message away again. */
  toast: (message: string, options?: Options) => () => void;
  /** Does what the button of the newest message does, such as undo. */
  runLast: () => void;
}
const Context = createContext<Toasts | null>(null);
const nowhere: Toasts = { toast: () => () => {}, runLast: () => {} };
export const useToasts = () => useContext(Context) ?? nowhere;

/** Inside of another one it does nothing, so all messages are in one place. */
export function ToastProvider({ children }: { children: ReactNode }) {
  return useContext(Context) ? children : <Own>{children}</Own>;
}
function Own({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const now = useRef(toasts);
  now.current = toasts;
  const last = useRef(0);
  const dismiss = useCallback((id: ToastData["id"]) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const value = useMemo<Toasts>(
    () => ({
      toast(message, { tone = "success", action, for: time = tone === "error" || action ? 8000 : 4000 } = {}) {
        const id = ++last.current;
        setToasts((all) => [...all.slice(-2), { id, message, tone, action }]);
        setTimeout(() => dismiss(id), time);
        return () => dismiss(id);
      },
      runLast() {
        const t = now.current.findLast((t) => t.action && (t.action as Options["action"])?.undoes !== false);
        if (!t) return;
        dismiss(t.id);
        t.action!.run();
      },
    }),
    [dismiss],
  );
  return (
    <Context value={value}>
      {children}
      <Toaster toasts={toasts} onDismiss={dismiss} />
    </Context>
  );
}
