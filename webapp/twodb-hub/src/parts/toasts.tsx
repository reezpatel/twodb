import { Toaster, type ToastData, type ToastTone } from "@twodb/blocks";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

type Show = (message: string, tone?: ToastTone) => void;
const Context = createContext<Show>(() => {});
export const useToast = () => useContext(Context);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const last = useRef(0);
  const dismiss = useCallback((id: ToastData["id"]) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback<Show>(
    (message, tone = "success") => {
      const id = ++last.current;
      setToasts((all) => [...all.slice(-3), { id, message, tone }]);
      setTimeout(() => dismiss(id), tone === "error" ? 8000 : 4000);
    },
    [dismiss],
  );
  return (
    <Context value={show}>
      {children}
      <Toaster toasts={toasts} onDismiss={dismiss} />
    </Context>
  );
}
