// Session, URL-backed navigation, toasts and native capture state.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { sessionClear, sessionGet, sessionSave } from "../lib/auth";
import { setTransport } from "../lib/client";
import type { Session } from "../lib/types";
import type { ToastData, ToastTone } from "@twodb/blocks";
import { diag } from "../lib/diag";
import { onOutboxChange, outboxStatus, type OutboxStatus } from "../lib/outbox";
import { pageFromLocation, type AppPage } from "./pages";
import { initializePages, pushPage, readPages, recoverPinBoard, replacePage, writePages } from "./history";

export type Page = AppPage;

interface AppState {
  booted: boolean;
  session: Session | null;
  signIn: (session: Session) => Promise<void>;
  signOut: () => Promise<void>;
  page: Page;
  navigate: (page: Page) => void;
  replace: (page: Page) => void;
  resolvePinBoard: (boardId: string) => void;
  back: () => void;
  canGoBack: boolean;
  toast: (message: ReactNode, tone?: ToastTone, action?: ToastData["action"]) => void;
  toasts: ToastData[];
  dismissToast: (id: ToastData["id"]) => void;
  dataVersion: number;
  bumpData: () => void;
  pendingShare: PendingShare | null;
  setPendingShare: (share: PendingShare | null) => void;
  outbox: OutboxStatus;
}

export interface PendingShare {
  kind: "capture";
}

declare global {
  interface Window {
    /** Called by MainActivity for native system Back, not exposed as a Java object. */
    __inkeepBack?: () => boolean;
  }
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [booted, setBooted] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [pages, setPages] = useState<Page[]>(initializePages);
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const [dataVersion, setDataVersion] = useState(0);
  const [pendingShare, setPendingShare] = useState<PendingShare | null>(null);
  const [outbox, setOutbox] = useState<OutboxStatus>({ pending: 0, items: [] });
  const counter = useRef(0);
  const page = pages[pages.length - 1]!;

  useEffect(() => {
    outboxStatus()
      .then(setOutbox)
      .catch(() => undefined);
    const stop = onOutboxChange((next) => {
      setOutbox(next);
      if (next.pending === 0) setDataVersion((value) => value + 1);
    });
    return () => {
      void stop.then((unsubscribe) => unsubscribe());
    };
  }, []);

  useEffect(() => {
    diag("session: loading");
    sessionGet()
      .then(setSession)
      .catch((error) => {
        diag(`session: error ${String(error)}`);
        setSession(null);
      })
      .finally(() => setBooted(true));
  }, []);

  // This ref also avoids child fetch effects running before the transport is installed.
  const signOutRef = useRef<() => Promise<void>>(async () => undefined);
  useMemo(() => {
    setTransport(session ? { session, onUnauthorized: () => void signOutRef.current() } : null);
    return null;
  }, [session]);

  const dismissToast = useCallback((id: ToastData["id"]) => setToasts((items) => items.filter((item) => item.id !== id)), []);
  const toast = useCallback(
    (message: ReactNode, tone: ToastTone = "info", action?: ToastData["action"]) => {
      const id = ++counter.current;
      setToasts((items) => [...items.slice(-2), { id, message, tone, action }]);
      window.setTimeout(() => dismissToast(id), tone === "error" ? 6000 : 3500);
    },
    [dismissToast],
  );

  const navigate = useCallback((next: Page) => {
    setPages((current) => {
      const updated = pushPage(current, next);
      writePages("push", updated);
      return updated;
    });
  }, []);

  const replace = useCallback((next: Page) => {
    setPages((current) => {
      const updated = replacePage(current, next);
      writePages("replace", updated);
      return updated;
    });
  }, []);

  const resolvePinBoard = useCallback((boardId: string) => {
    setPages((current) => {
      const updated = recoverPinBoard(current, boardId);
      if (updated) writePages("replace", updated);
      return updated ?? current;
    });
  }, []);

  const back = useCallback(() => {
    if (pages.length > 1) {
      if (window.history.state?.inkeep) window.history.back();
      else setPages((current) => current.slice(0, -1));
    } else if (page.kind === "pin") {
      replace(page.boardId ? { kind: "board", boardId: page.boardId } : { kind: "boards" });
    }
  }, [pages.length, page, replace]);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const restored = readPages(event.state);
      setPages(restored ?? [pageFromLocation(window.location) ?? { kind: "boards" }]);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Native Back and the toolbar share the same URL/page transition. Root destinations exit normally.
  useEffect(() => {
    window.__inkeepBack = () => {
      if (pages.length === 1 && page.kind !== "pin") return false;
      back();
      return true;
    };
    return () => {
      delete window.__inkeepBack;
    };
  }, [back, page.kind, pages.length]);

  const signIn = useCallback(async (next: Session) => {
    await sessionSave(next);
    setSession(next);
  }, []);

  // Replace the current route with a root; native Back will not walk authenticated history.
  const signOut = useCallback(async () => {
    try {
      await sessionClear();
    } finally {
      setSession(null);
      const root: Page[] = [{ kind: "boards" }];
      setPages(root);
      writePages("replace", root);
      // Signed-out capture remains available through the durable native outbox.
    }
  }, []);
  signOutRef.current = signOut;

  const bumpData = useCallback(() => setDataVersion((value) => value + 1), []);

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
    () => ({
      booted,
      session,
      signIn,
      signOut,
      page,
      navigate,
      replace,
      resolvePinBoard,
      back,
      canGoBack: pages.length > 1 || page.kind === "pin",
      toast,
      toasts,
      dismissToast,
      dataVersion,
      bumpData,
      pendingShare,
      setPendingShare,
      outbox,
    }),
    [
      booted,
      session,
      signIn,
      signOut,
      page,
      pages.length,
      navigate,
      replace,
      resolvePinBoard,
      back,
      toast,
      toasts,
      dismissToast,
      dataVersion,
      bumpData,
      pendingShare,
      outbox,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const value = useContext(Ctx);
  if (!value) throw new Error("useApp must be used inside <AppProvider>");
  return value;
}
