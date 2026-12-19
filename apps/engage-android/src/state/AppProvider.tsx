// Global app state: session, active tab, toasts. One holding hook (`useApp`) that pages consume.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ToastData, ToastTone } from "@twodb/blocks";
import { native } from "../lib/native";
import { setTransport } from "../lib/client";
import { diag } from "../lib/diag";
import type { Session } from "../lib/types";

export type Tab = "mail" | "calendar" | "messages" | "contacts";

interface AppState {
  booted: boolean;
  session: Session | null;
  signIn: (session: Session) => Promise<void>;
  signOut: () => Promise<void>;
  tab: Tab;
  setTab: (tab: Tab) => void;
  toast: (message: ReactNode, tone?: ToastTone) => void;
  toasts: ToastData[];
  dismissToast: (id: ToastData["id"]) => void;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [booted, setBooted] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [tab, setTab] = useState<Tab>("messages");
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const counter = useRef(0);

  useEffect(() => {
    native
      .sessionGet()
      .then(setSession)
      .catch((e) => {
        diag(`session: ${String(e)}`);
        setSession(null);
      })
      .finally(() => setBooted(true));
  }, []);

  // The transport is set while rendering (memoised on `session`), not in an effect: child effects run
  // before parent effects, so an effect here would leave the first fetch after boot without a transport.
  const signOutRef = useRef<() => Promise<void>>(async () => undefined);
  useMemo(() => {
    setTransport(session ? { session, onUnauthorized: () => void signOutRef.current() } : null);
    return null;
  }, [session]);

  const dismissToast = useCallback((id: ToastData["id"]) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (message: ReactNode, tone: ToastTone = "info") => {
      const id = ++counter.current;
      setToasts((t) => [...t.slice(-2), { id, message, tone }]);
      window.setTimeout(() => dismissToast(id), tone === "error" ? 6000 : 3500);
    },
    [dismissToast],
  );

  const signIn = useCallback(async (next: Session) => {
    await native.sessionSave(next);
    setSession(next);
    setTab("messages");
  }, []);
  const signOut = useCallback(async () => {
    try {
      await native.sessionClear();
    } finally {
      setSession(null);
    }
  }, []);
  signOutRef.current = signOut;

  const value = useMemo<AppState>(() => ({ booted, session, signIn, signOut, tab, setTab, toast, toasts, dismissToast }), [booted, session, signIn, signOut, tab, toast, toasts, dismissToast]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const value = useContext(Ctx);
  if (!value) throw new Error("useApp outside AppProvider");
  return value;
}
