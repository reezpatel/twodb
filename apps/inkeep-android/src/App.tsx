import { useCallback, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { FormDialog, IconButton, InkeepConsoleShell, Input, MobileAppShell, MobileAppSplash, type InkeepConsoleView, type MobileAppToast } from "@twodb/blocks";
import { useBoards } from "./hooks/useInkeep";
import { AppProvider, useApp } from "./state/AppProvider";
import { BoardPage } from "./pages/BoardPage";
import { PinDetailPage } from "./pages/PinDetailPage";
import { BookmarksPage } from "./pages/BookmarksPage";
import { DeletedPage } from "./pages/DeletedPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SignInPage } from "./pages/SignInPage";
import { ShareReceiver } from "./pages/ShareReceiver";
import { useNativeLinks } from "./useNativeLinks";
import logo from "./assets/inkeep.png";

const inkeepLogo = <img src={logo} alt="Inkeep" />;

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const { booted, session, page, navigate, back, canGoBack, toasts, dismissToast } = useApp();
  const { boards, loading: boardsLoading, error: boardsError } = useBoards();
  const boardId = page.kind === "board" || page.kind === "pin" ? page.boardId : undefined;
  const boardName = boards?.find((board) => board.id === boardId)?.name ?? "Board";
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [addingPin, setAddingPin] = useState(false);
  const [addingBookmark, setAddingBookmark] = useState(false);
  const [pinTitle, setPinTitle] = useState<string | null>(null);
  const handlePinTitle = useCallback((title: string) => setPinTitle(title), []);
  useNativeLinks();

  // Dismiss page-owned dialogs when their page disappears (navigation, back, or sign-out).
  useEffect(() => {
    setCreatingBoard(false);
    setAddingPin(false);
    setAddingBookmark(false);
  }, [page, session]);

  if (!booted) {
    return (
      <MobileAppSplash
        appName="Inkeep"
        description="Pin boards and bookmarks from your TwoDB workspace."
        icon={inkeepLogo}
        iconVariant="image"
        loadingLabel="Opening your workspace…"
      />
    );
  }

  const view: InkeepConsoleView =
    page.kind === "board"
      ? { kind: "board", boardId: page.boardId }
      : page.kind === "pin"
        ? page.boardId
          ? { kind: "board", boardId: page.boardId }
          : { kind: "all" }
        : page.kind === "bookmarks"
          ? page.folderId === "deleted"
            ? { kind: "deleted" }
            : { kind: "bookmarks" }
          : page.kind === "settings"
            ? { kind: "settings" }
            : { kind: "all" };
  const onSidebarNavigate = (next: InkeepConsoleView) => {
    if (next.kind === "all") navigate({ kind: "boards" });
    else if (next.kind === "board") navigate({ kind: "board", boardId: next.boardId });
    else if (next.kind === "settings") navigate({ kind: "settings" });
    else if (next.kind === "deleted") navigate({ kind: "bookmarks", folderId: "deleted" });
    else navigate({ kind: "bookmarks" });
  };
  const title =
    page.kind === "pin"
      ? boardName
      : page.kind === "board"
        ? boardName
        : page.kind === "bookmarks" && page.folderId === "deleted"
          ? "Deleted"
          : page.kind === "bookmarks"
            ? "Bookmarks"
            : page.kind === "settings"
              ? "Settings"
              : "All pins";
  const onAdd =
    page.kind === "boards" || page.kind === "board"
      ? () => setAddingPin(true)
      : page.kind === "bookmarks" && page.folderId !== "deleted"
        ? () => setAddingBookmark(true)
        : undefined;
  return (
    <MobileAppShell
      title={title}
      navItems={[]}
      activeNavId=""
      onNavigate={() => {}}
      chrome="content"
      signedOut={!session ? <SignInPage /> : undefined}
      toasts={toasts.map(toMobileToast)}
      onDismissToast={dismissToast}
      overlay={<ShareReceiver />}
    >
      {session ? (
        <InkeepConsoleShell
          boards={boards ?? []}
          logo={inkeepLogo}
          boardsLoading={boardsLoading}
          boardsError={boardsError}
          view={view}
          onNavigate={onSidebarNavigate}
          onCreateBoard={() => setCreatingBoard(true)}
          title={title}
          detailTitle={page.kind === "pin" ? pinTitle : undefined}
          mobile
          actionLabel={onAdd && page.kind !== "bookmarks" ? "Add pin" : page.kind === "bookmarks" && page.folderId !== "deleted" ? "Add bookmark" : undefined}
          onAction={onAdd}
          toolbarLeading={
            canGoBack ? (
              <IconButton label="Back" size="md" onClick={back}>
                <ArrowLeft />
              </IconButton>
            ) : null
          }
        >
          {page.kind === "boards" ? <BoardPage adding={addingPin} onAddingChange={setAddingPin} /> : null}
          {page.kind === "board" ? <BoardPage key={page.boardId} boardId={page.boardId} adding={addingPin} onAddingChange={setAddingPin} /> : null}
          {page.kind === "pin" ? <PinDetailPage key={page.pinId} pinId={page.pinId} onTitleChange={handlePinTitle} /> : null}
          {page.kind === "bookmarks" && page.folderId === "deleted" ? <DeletedPage /> : null}
          {page.kind === "bookmarks" && page.folderId !== "deleted" ? (
            <BookmarksPage folderId={page.folderId} adding={addingBookmark} onAddingChange={setAddingBookmark} />
          ) : null}
          {page.kind === "settings" ? <SettingsPage /> : null}
          <NewBoardDialog open={creatingBoard} onOpenChange={setCreatingBoard} />
        </InkeepConsoleShell>
      ) : null}
    </MobileAppShell>
  );
}

function NewBoardDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { create } = useBoards();
  const { navigate, toast } = useApp();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setName("");
    setDescription("");
    setError(null);
  }, [open]);
  const submit = async () => {
    if (!name.trim()) return setError("Give the board a name");
    setBusy(true);
    setError(null);
    try {
      const board = await create(name.trim(), description.trim() || undefined);
      onOpenChange(false);
      toast("Board created", "success");
      navigate({ kind: "board", boardId: board.id });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the board");
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New board"
      description="A board groups pins you save from your phone or the extension."
      submitLabel="Create"
      onSubmit={() => void submit()}
      busy={busy}
      error={error}
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Name</span>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Reading list" autoFocus />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Description (optional)</span>
          <Input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What goes here?" />
        </label>
      </div>
    </FormDialog>
  );
}

function toMobileToast(toast: ReturnType<typeof useApp>["toasts"][number]): MobileAppToast {
  return {
    ...toast,
    action: toast.action ? { label: toast.action.label, onSelect: toast.action.run } : undefined,
  };
}
