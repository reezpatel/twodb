import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { diag } from "./lib/diag";
import { DEEP_LINK_EVENT } from "./lib/auth";
import { AppProvider, useApp } from "./state/AppProvider";
import { Toaster } from "@twodb/blocks";
import { BoardsPage } from "./pages/BoardsPage";
import { BoardPage } from "./pages/BoardPage";
import { BookmarksPage } from "./pages/BookmarksPage";
import { DeletedPage } from "./pages/DeletedPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SignInPage } from "./pages/SignInPage";
import { ShareReceiver } from "./pages/ShareReceiver";
import { BottomNav } from "./partials/BottomNav";

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const { booted, session, page, navigate, toasts, dismissToast, setPendingShare } = useApp();
  const [bootUrl, setBootUrl] = useState<string | null>(null);

  // `inkeep://capture` on cold start (SnapKeyMap "Open a link"). Only capture links are taken here:
  // a parked `inkeep://auth` from a sign-in return belongs to the next `signIn()` call, which
  // picks it up before opening the browser.
  useEffect(() => {
    invoke<string | null>("take_deep_link", { prefix: "inkeep://capture" })
      .then((url) => setBootUrl(url ?? null))
      .catch(() => setBootUrl(null));
  }, []);

  // Share sheet payloads arrive as Tauri events from the native side (ShareActivity / MainActivity
  // hand-off). `inkeep://capture` normally goes straight to CaptureActivity (manifest), but a warm
  // MainActivity can still receive one if Android resolves it there; route it to the same receiver.
  useEffect(() => {
    const stops: Array<() => void> = [];
    listen<unknown>("inkeep://share", (e) => {
      const p = e.payload as { kind?: string; text?: string; path?: string; mimeType?: string };
      if (p?.kind) setPendingShare({ kind: p.kind as "text" | "image", text: p.text ?? undefined, path: p.path ?? undefined, mimeType: p.mimeType ?? undefined });
    })
      .then((f) => stops.push(f))
      .catch(() => undefined);
    listen<string>(DEEP_LINK_EVENT, (e) => {
      if (typeof e.payload === "string" && e.payload.startsWith("inkeep://capture")) setPendingShare({ kind: "capture" });
    })
      .then((f) => stops.push(f))
      .catch(() => undefined);
    return () => stops.forEach((f) => f());
  }, [setPendingShare]);

  useEffect(() => {
    if (!bootUrl) return;
    const u = new URL(bootUrl);
    if (u.host === "capture") {
      // Legacy path: the native shortcut launches CaptureActivity directly; a cold-start deep link
      // means SnapKeyMap used "Open a link". Hand it to the same receiver.
      setPendingShare({ kind: "capture" });
    }
    setBootUrl(null);
  }, [bootUrl, setPendingShare]);

  if (!booted) {
    void diag(`shell: waiting for boot (session=${session ? "set" : "none"})`);
    return null;
  }
  void diag(`shell: booted session=${session ? "yes" : "no"}`);
  if (!session) return <SignInPage />;

  return (
    <div className="flex h-full flex-col">
      <main className="min-h-0 flex-1">
        {page.kind === "boards" ? <BoardsPage /> : null}
        {page.kind === "board" ? <BoardPage boardId={page.boardId} boardName={page.boardName} /> : null}
        {page.kind === "bookmarks" && page.folderId === "deleted" ? <DeletedPage /> : null}
        {page.kind === "bookmarks" && page.folderId !== "deleted" ? <BookmarksPage /> : null}
        {page.kind === "settings" ? <SettingsPage /> : null}
      </main>
      <BottomNav page={page} onNavigate={navigate} />
      <ShareReceiver />
      <Toaster toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

