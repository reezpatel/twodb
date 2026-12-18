// Global app state: session, navigation, toasts. One holding hook (`useApp`) that pages consume.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { sessionClear, sessionGet, sessionSave } from "../lib/auth";
import { setTransport } from "../lib/client";
import type { Session } from "../lib/types";
import type { ToastData, ToastTone } from "@twodb/blocks";
import { diag } from "../lib/diag";
import { onOutboxChange, outboxStatus, type OutboxStatus } from "../lib/outbox";

export type Page = { kind: "boards" } | { kind: "board"; boardId: string; boardName: string } | { kind: "bookmarks"; folderId?: string } | { kind: "settings" };

interface AppState {
  booted: boolean;
  session: Session | null;
  signIn: (session: Session) => Promise<void>;
  signOut: () => Promise<void>;
  page: Page;
  navigate: (page: Page) => void;
  back: () => void;
  canGoBack: boolean;
  toast: (message: ReactNode, tone?: ToastTone, action?: ToastData["action"]) => void;
  toasts: ToastData[];
  dismissToast: (id: ToastData["id"]) => void;
  /** Bumped after a share/capture saved something so lists refresh. */
  dataVersion: number;
  bumpData: () => void;
  /** Pending share payload delivered by the native ShareActivity, consumed once by the shell. */
  pendingShare: PendingShare | null;
  setPendingShare: (share: PendingShare | null) => void;
  /** Screenshots waiting to reach the server (offline / signed out); kept in the Rust outbox. */
  outbox: OutboxStatus;
}

/**
 * Work handed to the UI by native entry points, consumed once by <ShareReceiver/>:
 * - `text`  — Android share sheet (url or arbitrary text) → pin on the default board
 * - `image` — Android share sheet (image) or a finished screenshot → image pin
 * - `capture` — SnapKeyMap opened `inkeep://capture` → run the native capture flow
 */
export interface PendingShare {
  kind: "text" | "image" | "capture";
  text?: string;
  /** Local file path (image), or a `content://` URI the native side already copied to cache. */
  path?: string;
  mimeType?: string;
  /** Destination override (share target board picker); default board when absent. */
  boardId?: string | null;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [booted, setBooted] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [history, setHistory] = useState<Page[]>([{ kind: "boards" }]);
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const [dataVersion, setDataVersion] = useState(0);
  const [pendingShare, setPendingShare] = useState<PendingShare | null>(null);
  const [outbox, setOutbox] = useState<OutboxStatus>({ pending: 0, items: [] });
  const counter = useRef(0);

  // Outbox: load once, then follow the core's change events (capture queued, flush, connectivity).
  useEffect(() => {
    outboxStatus().then(setOutbox).catch(() => undefined);
    const stop = onOutboxChange((s) => {
      setOutbox(s);
      if (s.pending === 0) setDataVersion((v) => v + 1);
    });
    return () => {
      void stop.then((f) => f());
    };
  }, []);

  useEffect(() => {
    diag("session: loading");
    sessionGet()
      .then((s) => {
        diag(`session: loaded ${s ? `ok (${s.workspaceName})` : "none"}`);
        setSession(s);
      })
      .catch((e) => {
        diag(`session: error ${String(e)}`);
        setSession(null);
      })
      .finally(() => setBooted(true));
  }, []);

  // Keep the gateway transport in sync with the session; a 401 from anywhere signs the user out.
  // Done while rendering (memoised on `session`), NOT in an effect: child effects (the boards/pins
  // fetches) run before parent effects, so an effect here left them seeing "no transport" for the
  // first fetch after every boot/sign-in — the "Could not load … / Sign in to Inkeep first" flash
  // that disappeared on Retry. `setTransport` is idempotent per session.
  const signOutRef = useRef<() => Promise<void>>(async () => undefined);
  useMemo(() => {
    setTransport(session ? { session, onUnauthorized: () => void signOutRef.current() } : null);
    return null;
  }, [session]);

  const dismissToast = useCallback((id: ToastData["id"]) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (message: ReactNode, tone: ToastTone = "info", action?: ToastData["action"]) => {
      const id = ++counter.current;
      setToasts((t) => [...t.slice(-2), { id, message, tone, action }]);
      window.setTimeout(() => dismissToast(id), tone === "error" ? 6000 : 3500);
    },
    [dismissToast],
  );

  const signIn = useCallback(async (next: Session) => {
    await sessionSave(next);
    setSession(next);
    setHistory([{ kind: "boards" }]);
  }, []);

  const signOut = useCallback(async () => {
    try {
      await sessionClear();
    } finally {
      setSession(null);
      setPendingShare(null);
    }
  }, []);

  // The transport's `onUnauthorized` must call the latest `signOut`; assigned during render so it
  // is current before any child effect can fire a request.
  signOutRef.current = signOut;

  const navigate = useCallback((page: Page) => setHistory((h) => [...h, page]), []);
  const back = useCallback(() => setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h)), []);
  const bumpData = useCallback(() => setDataVersion((v) => v + 1), []);

  // Coming back to the app (from the launcher, the share sheet, the sign-in browser, or after the
  // screen was off) refreshes boards/pins/bookmarks: lists key on `dataVersion`. Only when the app
  // was actually away for a moment, so a notification-shade pull does not re-fetch everything.
  useEffect(() => {
    if (!session) return;
    let away = false;
    const hiddenAt = () => {
      if (document.visibilityState === "hidden") away = true;
    };
    const shown = () => {
      if (document.visibilityState !== "visible" || !away) return;
      away = false;
      bumpData();
      diag("focus: refreshing data");
    };
    document.addEventListener("visibilitychange", hiddenAt);
    document.addEventListener("visibilitychange", shown);
    return () => {
      document.removeEventListener("visibilitychange", hiddenAt);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [session, bumpData]);

  const value = useMemo<AppState>(
    () => ({ booted, session, signIn, signOut, page: history[history.length - 1]!, navigate, back, canGoBack: history.length > 1, toast, toasts, dismissToast, dataVersion, bumpData, pendingShare, setPendingShare, outbox }),
    [booted, session, signIn, signOut, history, navigate, back, toast, toasts, dismissToast, dataVersion, bumpData, pendingShare, outbox],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside <AppProvider>");
  return v;
}

