import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Toaster, type ToastData, type ToastTone } from "../../src";

export type ShowToast = (message: string, tone?: ToastTone, action?: ToastData["action"]) => void;
const Show = createContext<ShowToast>(() => {});
export const useToast = () => useContext(Show);

/** Shows messages above everything in it. */
export function Toasts({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const last = useRef(0);
  const timers = useRef(new Set<number>());
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const dismiss = useCallback((id: ToastData["id"]) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback<ShowToast>(
    (message, tone = "success", action) => {
      const id = ++last.current;
      setToasts((all) => [...all.slice(-3), { id, message, tone, action }]);
      timers.current.add(window.setTimeout(() => dismiss(id), tone === "error" || action ? 8000 : 4000));
    },
    [dismiss],
  );
  return (
    <Show value={show}>
      {children}
      <Toaster toasts={toasts} onDismiss={dismiss} />
    </Show>
  );
}

/** A link to a page that is not in the particle. */
export function OutsideLink({ children }: { children: ReactNode }) {
  const toast = useToast();
  return (
    <a
      href="#"
      onClick={(e) => {
        e.preventDefault();
        toast("This page is not part of the particle.", "info");
      }}
    >
      {children}
    </a>
  );
}
