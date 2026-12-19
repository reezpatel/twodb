import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { BookMarked, Pin as PinIcon, Plus, Settings } from "lucide-react";
import { MobileAppFab, MobileAppShell, MobileAppSplash, type MobileAppNavItem, type MobileAppToast } from "@twodb/blocks";
import { diag } from "./lib/diag";
import { DEEP_LINK_EVENT } from "./lib/auth";
import { takeNativeLink } from "./lib/navigation";
import { useBoards } from "./hooks/useInkeep";
import { AppProvider, useApp, type Page } from "./state/AppProvider";
import { pinIdFromDeepLink } from "./state/deep-links";
import { BoardsPage } from "./pages/BoardsPage";
import { BoardPage } from "./pages/BoardPage";
import { PinDetailPage } from "./pages/PinDetailPage";
import { BookmarksPage } from "./pages/BookmarksPage";
import { DeletedPage } from "./pages/DeletedPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SignInPage } from "./pages/SignInPage";
import { ShareReceiver } from "./pages/ShareReceiver";

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const { booted, session, page, navigate, back, canGoBack, toasts, dismissToast, setPendingShare } = useApp();
  const { boards } = useBoards();
  const boardId = page.kind === "board" || page.kind === "pin" ? page.boardId : undefined;
  const boardName = boards?.find((board) => board.id === boardId)?.name ?? "Board";
  const [bootUrl, setBootUrl] = useState<string | null>(null);
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [addingPin, setAddingPin] = useState(false);
  const [addingBookmark, setAddingBookmark] = useState(false);
  const [pendingPinId, setPendingPinId] = useState<string | null>(null);

  // `inkeep://capture` on cold start (SnapKeyMap "Open a link"). Only capture links are taken here:
  // a parked `inkeep://auth` from a sign-in return belongs to the next `signIn()` call, which
  // picks it up before opening the browser.
  useEffect(() => {
    void takeNativeLink("inkeep://open-pin").then((url) => {
      if (url) setPendingPinId(pinIdFromDeepLink(url));
    });
    invoke<string | null>("take_deep_link", { prefix: "inkeep://capture" })
      .then((url) => setBootUrl(url ?? null))
      .catch(() => setBootUrl(null));
  }, []);

  // `inkeep://capture` normally goes straight to CaptureActivity (manifest), but a warm MainActivity
  // can still receive one if Android resolves it there; route it to the same receiver. (Share-sheet
  // items no longer come through here: ShareActivity saves them in the background via Rust.)
  useEffect(() => {
    const stops: Array<() => void> = [];
    listen<string>(DEEP_LINK_EVENT, (e) => {
      if (typeof e.payload !== "string") return;
      if (e.payload.startsWith("inkeep://capture")) setPendingShare({ kind: "capture" });
      const pinId = pinIdFromDeepLink(e.payload);
      if (pinId) setPendingPinId(pinId);
    })
      .then((f) => stops.push(f))
      .catch(() => undefined);
    return () => stops.forEach((f) => f());
  }, [setPendingShare, navigate]);

  useEffect(() => {
    if (!session || !pendingPinId) return;
    navigate({ kind: "pin", pinId: pendingPinId });
    setPendingPinId(null);
  }, [session, pendingPinId, navigate]);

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

  // Dismiss page-owned dialogs when their page disappears (tab change, back, or sign-out).
  // Opening a dialog does not change either dependency, so it cannot immediately close itself.
  useEffect(() => {
    setCreatingBoard(false);
    setAddingPin(false);
    setAddingBookmark(false);
  }, [page, session]);

  const navItems = useMemo<MobileAppNavItem[]>(
    () => [
      { id: "boards", label: "Boards", icon: <PinIcon /> },
      { id: "bookmarks", label: "Bookmarks", icon: <BookMarked /> },
      { id: "settings", label: "Settings", icon: <Settings /> },
    ],
    [],
  );

  if (!booted) {
    void diag(`shell: waiting for boot (session=${session ? "set" : "none"})`);
    return (
      <MobileAppSplash
        appName="Inkeep"
        description="Pin boards and bookmarks from your TwoDB workspace."
        icon={<PinIcon />}
        loadingLabel="Opening your workspace…"
      />
    );
  }
  void diag(`shell: booted session=${session ? "yes" : "no"}`);

  const activeNavId = page.kind === "board" || page.kind === "pin" ? "boards" : page.kind;
  const headerAction =
    page.kind === "boards" ? (
      <MobileAppFab label="Create new board" onClick={() => setCreatingBoard(true)}>
        <Plus />
      </MobileAppFab>
    ) : page.kind === "board" ? (
      <MobileAppFab label="Add a pin" onClick={() => setAddingPin(true)}>
        <Plus />
      </MobileAppFab>
    ) : page.kind === "bookmarks" && page.folderId !== "deleted" ? (
      <MobileAppFab label="Add a bookmark" onClick={() => setAddingBookmark(true)}>
        <Plus />
      </MobileAppFab>
    ) : null;

  return (
    <MobileAppShell
      title={
        page.kind === "board"
          ? boardName
          : page.kind === "pin"
            ? "Pin details"
            : page.kind === "bookmarks" && page.folderId === "deleted"
              ? "Deleted"
              : page.kind === "bookmarks"
                ? "Bookmarks"
                : page.kind === "settings"
                  ? "Settings"
                  : "Boards"
      }
      navItems={navItems}
      activeNavId={activeNavId}
      onNavigate={(id) => navigate(navPage(id))}
      onBack={canGoBack ? back : undefined}
      headerAction={headerAction}
      signedOut={!session ? <SignInPage /> : undefined}
      toasts={toasts.map(toMobileToast)}
      onDismissToast={dismissToast}
      overlay={<ShareReceiver />}
    >
      {session ? (
        <>
          {page.kind === "boards" ? <BoardsPage creating={creatingBoard} onCreatingChange={setCreatingBoard} /> : null}
          {page.kind === "board" ? <BoardPage key={page.boardId} boardId={page.boardId} adding={addingPin} onAddingChange={setAddingPin} /> : null}
          {page.kind === "pin" ? <PinDetailPage key={page.pinId} pinId={page.pinId} /> : null}
          {page.kind === "bookmarks" && page.folderId === "deleted" ? <DeletedPage /> : null}
          {page.kind === "bookmarks" && page.folderId !== "deleted" ? <BookmarksPage adding={addingBookmark} onAddingChange={setAddingBookmark} /> : null}
          {page.kind === "settings" ? <SettingsPage /> : null}
        </>
      ) : null}
    </MobileAppShell>
  );
}

function navPage(id: string): Page {
  if (id === "bookmarks") return { kind: "bookmarks" };
  if (id === "settings") return { kind: "settings" };
  return { kind: "boards" };
}

function toMobileToast(toast: ReturnType<typeof useApp>["toasts"][number]): MobileAppToast {
  return {
    ...toast,
    action: toast.action ? { label: toast.action.label, onSelect: toast.action.run } : undefined,
  };
}
