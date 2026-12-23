import type { FolderSelection } from "../folder-tree";
import { InkeepConsoleAddBookmarkDialog, InkeepConsoleEditBookmarkDialog, inkeepConsoleEmptyBookmarkDraft } from "./bookmark-dialogs";
import { InkeepConsoleBookmarksScreen } from "./bookmarks";
import { InkeepConsoleBoardsScreen } from "./boards";
import { InkeepConsoleCreateBoardDialog, type InkeepConsoleCreateBoardDraft } from "./create-board-dialog";
import { InkeepConsoleCreateFolderDialog } from "./folder-dialogs";
import { InkeepConsoleDeleteConfirmation, type InkeepConsoleDeleteTarget } from "./delete-confirmation";
import { InkeepConsoleDeletedScreen } from "./deleted";
import { InkeepConsoleAddPinDialog, inkeepConsoleEmptyPinForm } from "./add-pin-dialog";
import { InkeepConsoleEditPinDialog } from "./pin-dialogs";
import { InkeepConsoleSettingsScreen } from "./settings";
import { InkeepConsoleShell } from "./shell";
import {
  inkeepConsoleClosedDialogs,
  type InkeepConsoleBoard,
  type InkeepConsoleBookmark,
  type InkeepConsoleBookmarkDraft,
  type InkeepConsoleCreateBookmarkInput,
  type InkeepConsoleCreatePinInput,
  type InkeepConsoleDeletedItem,
  type InkeepConsoleDialogState,
  type InkeepConsoleEditBookmarkPatch,
  type InkeepConsoleEditPinPatch,
  type InkeepConsoleEditPinValue,
  type InkeepConsoleFolderTreeState,
  type InkeepConsoleLinkPreviewState,
  type InkeepConsolePinDetail,
  type InkeepConsolePinForm,
  type InkeepConsoleTag,
  type InkeepConsoleView,
} from "./types";
import type { PinCardData } from "../pin-card";

export interface InkeepConsoleScreenProps {
  view: InkeepConsoleView;
  boards: InkeepConsoleBoard[];
  boardsLoading?: boolean;
  boardsError?: string | null;
  pins: PinCardData[];
  pinDetails: InkeepConsolePinDetail[];
  tags?: InkeepConsoleTag[];
  activeTag?: string;
  tagsLoading?: boolean;
  tagsError?: string | null;
  pinsLoading?: boolean;
  pinsError?: string | null;
  bookmarkSelection?: FolderSelection;
  bookmarks: InkeepConsoleBookmark[];
  bookmarksLoading?: boolean;
  bookmarksError?: string | null;
  folders: InkeepConsoleFolderTreeState;
  deletedItems: InkeepConsoleDeletedItem[];
  deletedSelectedIds?: readonly string[];
  deletedLoading?: boolean;
  deletedError?: string | null;
  deletedBusy?: boolean;
  settings: {
    defaultBoardId: string | null;
    loading?: boolean;
    saving?: boolean;
    error?: string | null;
    saved?: boolean;
  };
  dialogs?: InkeepConsoleDialogState;
  createBoardDraft?: InkeepConsoleCreateBoardDraft;
  createFolderDraft?: { name: string; parentId: string | null };
  renameFolderDraft?: { id: string; name: string };
  pinForm?: InkeepConsolePinForm;
  pinPreview?: InkeepConsoleLinkPreviewState;
  editPinValue?: InkeepConsoleEditPinValue;
  tagSuggestions?: string[];
  bookmarkDraft?: InkeepConsoleBookmarkDraft;
  editBookmarkDescription?: string;
  dialogBusy?: boolean;
  dialogError?: string | null;
  selectedPinId?: string | null;
  selectedPinLoading?: boolean;
  selectedPinError?: string | null;
  onOpenPin: (id: string) => void;
  onClosePin: () => void;
  onRetrySelectedPin: () => void;
  onNavigate: (view: InkeepConsoleView) => void;
  onDialogsChange: (dialogs: InkeepConsoleDialogState) => void;
  onSelectTag: (tag: string | undefined) => void;
  onRefreshPin?: (id: string) => void;
  onCreateBoardDraftChange: (draft: InkeepConsoleCreateBoardDraft) => void;
  onCreateBoard: (draft: InkeepConsoleCreateBoardDraft) => void;
  onPinFormChange: (form: InkeepConsolePinForm) => void;
  onCreatePin: (input: InkeepConsoleCreatePinInput) => void;
  onEditPinValueChange: (value: InkeepConsoleEditPinValue) => void;
  onSavePin: (id: string, patch: InkeepConsoleEditPinPatch) => void;
  onDeletePin: (id: string) => void;
  onSelectBookmarkFolder: (selection: FolderSelection) => void;
  onCreateFolder: (name: string, parentId: string | null) => Promise<unknown>;
  onCreateFolderDraftChange?: (draft: { name: string; parentId: string | null }) => void;
  onRenameFolderDraftChange?: (draft: { id: string; name: string }) => void;
  onRenameFolder: (id: string, name: string) => Promise<unknown>;
  onDeleteFolder: (id: string) => void;
  onBookmarkDraftChange: (draft: InkeepConsoleBookmarkDraft) => void;
  onCreateBookmark: (input: InkeepConsoleCreateBookmarkInput) => void;
  onEditBookmarkDescriptionChange: (description: string) => void;
  onSaveBookmark: (id: string, patch: InkeepConsoleEditBookmarkPatch) => void;
  onDeleteBookmark: (id: string) => void;
  onToggleDeleted: (item: InkeepConsoleDeletedItem, selected: boolean) => void;
  onToggleAllDeleted: (selected: boolean) => void;
  onRestoreDeleted: () => void;
  onPurgeDeleted: () => void;
  onDefaultBoardChange: (boardId: string | null) => void;
  onSaveSettings: (boardId: string | null) => void;
  onOpenDeleted?: () => void;
}

/** Entire Console plugin, with routing and every dialog controlled through props. */
function InkeepConsoleScreen(props: InkeepConsoleScreenProps) {
  const {
    view,
    boards,
    boardsLoading,
    boardsError,
    pins,
    pinDetails,
    tags = [],
    activeTag,
    tagsLoading,
    tagsError,
    pinsLoading,
    pinsError,
    bookmarkSelection = "all",
    bookmarks,
    bookmarksLoading,
    bookmarksError,
    folders,
    deletedItems,
    deletedSelectedIds = [],
    deletedLoading,
    deletedError,
    deletedBusy,
    settings,
    dialogs = inkeepConsoleClosedDialogs,
    createBoardDraft = { name: "", description: "" },
    createFolderDraft = { name: "", parentId: null },
    renameFolderDraft = { id: "", name: "" },
    pinForm = inkeepConsoleEmptyPinForm,
    pinPreview = { status: "idle" },
    editPinValue = { title: "", description: "", note: "", tags: [], boardId: "" },
    tagSuggestions = [],
    bookmarkDraft = inkeepConsoleEmptyBookmarkDraft,
    editBookmarkDescription = "",
    dialogBusy,
    dialogError,
    onNavigate,
    onDialogsChange,
  } = props;
  const selectedBoard = view.kind === "board" ? boards.find((board) => board.id === view.boardId) : undefined;
  const detailPin = pinDetails.find((pin) => pin.id === props.selectedPinId) ?? null;
  const editingPin = pins.find((pin) => pin.id === dialogs.editPinId);
  const deleteTarget: InkeepConsoleDeleteTarget | null = dialogs.deletePinId
    ? { kind: "pin", id: dialogs.deletePinId, name: pins.find((pin) => pin.id === dialogs.deletePinId)?.title ?? "Pin" }
    : dialogs.deleteBookmarkId
      ? { kind: "bookmark", id: dialogs.deleteBookmarkId, name: bookmarks.find((bookmark) => bookmark.id === dialogs.deleteBookmarkId)?.title ?? "Bookmark" }
      : dialogs.deleteFolder
        ? { kind: "folder", id: dialogs.deleteFolder.id, name: dialogs.deleteFolder.name }
        : null;
  const setDialog = <K extends keyof InkeepConsoleDialogState>(key: K, value: InkeepConsoleDialogState[K]) => onDialogsChange({ ...dialogs, [key]: value });

  let title = "All pins";
  let subtitle: string | undefined = `${pins.length} pin${pins.length === 1 ? "" : "s"}`;
  let actionLabel: string | undefined = "Add pin";
  let onAction: (() => void) | undefined = () => setDialog("addPin", true);
  if (view.kind === "board") {
    title = selectedBoard?.name ?? "Board";
    subtitle = selectedBoard?.description ?? `${pins.length} pin${pins.length === 1 ? "" : "s"}`;
  } else if (view.kind === "bookmarks") {
    title = bookmarkSelection === "all" ? "All bookmarks" : bookmarkSelection === "unfiled" ? "Unfiled" : "Bookmarks";
    subtitle = `${bookmarks.length} bookmark${bookmarks.length === 1 ? "" : "s"}`;
    actionLabel = "Add bookmark";
    onAction = () => setDialog("addBookmark", true);
  } else if (view.kind === "deleted") {
    title = "Deleted bookmarks";
    subtitle = "Restore items to your workspace, or permanently remove them.";
    actionLabel = undefined;
    onAction = undefined;
  } else if (view.kind === "settings") {
    title = "Settings";
    subtitle = undefined;
    actionLabel = undefined;
    onAction = undefined;
  }

  return (
    <InkeepConsoleShell
      boards={boards}
      boardsLoading={boardsLoading}
      boardsError={boardsError}
      view={view}
      onNavigate={onNavigate}
      onCreateBoard={() => setDialog("createBoard", true)}
      title={title}
      detailTitle={detailPin?.title ?? (props.selectedPinId ? "Loading pin…" : undefined)}
      subtitle={subtitle}
      actionLabel={actionLabel}
      onAction={onAction}
    >
      {view.kind === "all" || view.kind === "board" ? (
        <InkeepConsoleBoardsScreen
          pins={pins}
          boards={boards}
          selectedBoardId={selectedBoard?.id}
          tags={tags}
          activeTag={activeTag}
          tagsLoading={tagsLoading}
          tagsError={tagsError}
          loading={pinsLoading}
          error={pinsError}
          selectedPin={detailPin}
          selectedPinId={props.selectedPinId}
          selectedPinLoading={props.selectedPinLoading}
          selectedPinError={props.selectedPinError}
          onRetrySelectedPin={props.onRetrySelectedPin}
          onClosePin={props.onClosePin}
          onOpenPin={props.onOpenPin}
          onEditPin={(id) => setDialog("editPinId", id)}
          onRefreshPin={props.onRefreshPin}
          onDeletePin={(id) => setDialog("deletePinId", id)}
          onAddPin={() => setDialog("addPin", true)}
          onSelectTag={props.onSelectTag}
        />
      ) : null}
      {view.kind === "bookmarks" ? (
        <InkeepConsoleBookmarksScreen
          bookmarks={bookmarks}
          loading={bookmarksLoading}
          error={bookmarksError}
          selection={bookmarkSelection}
          folders={folders}
          onSelectFolder={props.onSelectBookmarkFolder}
          onCreateFolder={props.onCreateFolder}
          onRenameFolder={props.onRenameFolder}
          onDeleteFolder={(id, name) => setDialog("deleteFolder", { id, name })}
          onEdit={(id) => setDialog("editBookmarkId", id)}
          onDelete={(id) => setDialog("deleteBookmarkId", id)}
          onAdd={() => setDialog("addBookmark", true)}
          onRequestAddFolder={() => setDialog("createFolder", true)}
          onRequestRenameFolder={(id, name) => setDialog("renameFolder", { id, name })}
        />
      ) : null}
      {view.kind === "deleted" ? (
        <InkeepConsoleDeletedScreen
          items={deletedItems}
          selectedIds={deletedSelectedIds}
          loading={deletedLoading}
          error={deletedError}
          busy={deletedBusy}
          onToggle={props.onToggleDeleted}
          onToggleAll={props.onToggleAllDeleted}
          confirmation={dialogs.purgeDeleted}
          onRestoreSelected={props.onRestoreDeleted}
          onRequestPurge={(scope) => setDialog("purgeDeleted", scope)}
          onPurgeOpenChange={(open) => {
            if (!open) setDialog("purgeDeleted", null);
          }}
          onConfirmPurge={props.onPurgeDeleted}
        />
      ) : null}
      {view.kind === "settings" ? (
        <InkeepConsoleSettingsScreen
          boards={boards}
          {...settings}
          onDefaultBoardChange={props.onDefaultBoardChange}
          onSave={props.onSaveSettings}
          onOpenDeleted={props.onOpenDeleted ?? (() => props.onNavigate({ kind: "deleted" }))}
        />
      ) : null}

      <InkeepConsoleCreateBoardDialog
        open={dialogs.createBoard}
        value={createBoardDraft}
        onValueChange={props.onCreateBoardDraftChange}
        onOpenChange={(open) => setDialog("createBoard", open)}
        onCreate={props.onCreateBoard}
        busy={dialogBusy}
        error={dialogError}
      />
      <InkeepConsoleCreateFolderDialog
        open={dialogs.createFolder}
        title="New folder"
        value={createFolderDraft.name}
        onValueChange={(name) => props.onCreateFolderDraftChange?.({ ...createFolderDraft, name })}
        onOpenChange={(open) => setDialog("createFolder", open)}
        onSubmit={() => {
          if (createFolderDraft.name.trim())
            void props.onCreateFolder(createFolderDraft.name.trim(), createFolderDraft.parentId).then(() => setDialog("createFolder", false));
        }}
      />
      <InkeepConsoleCreateFolderDialog
        open={dialogs.renameFolder !== null}
        title="Rename folder"
        value={renameFolderDraft.name}
        onValueChange={(name) => props.onRenameFolderDraftChange?.({ ...renameFolderDraft, name })}
        onOpenChange={(open) => !open && setDialog("renameFolder", null)}
        onSubmit={() => {
          if (renameFolderDraft.id && renameFolderDraft.name.trim())
            void props.onRenameFolder(renameFolderDraft.id, renameFolderDraft.name.trim()).then(() => setDialog("renameFolder", null));
        }}
      />
      <InkeepConsoleAddPinDialog
        open={dialogs.addPin}
        boards={boards}
        value={pinForm}
        preview={pinPreview}
        tagSuggestions={tagSuggestions}
        onValueChange={props.onPinFormChange}
        onOpenChange={(open) => setDialog("addPin", open)}
        onCreate={props.onCreatePin}
        busy={dialogBusy}
        error={dialogError}
      />
      <InkeepConsoleEditPinDialog
        open={dialogs.editPinId !== null}
        sourceUrl={editingPin?.href}
        boards={boards}
        value={editPinValue}
        tagSuggestions={tagSuggestions}
        onValueChange={props.onEditPinValueChange}
        onOpenChange={(open) => {
          if (!open) setDialog("editPinId", null);
        }}
        onSave={(patch) => {
          if (dialogs.editPinId) props.onSavePin(dialogs.editPinId, patch);
        }}
        busy={dialogBusy}
        error={dialogError}
      />
      <InkeepConsoleAddBookmarkDialog
        open={dialogs.addBookmark}
        folders={folders.tree}
        value={bookmarkDraft}
        onValueChange={props.onBookmarkDraftChange}
        onOpenChange={(open) => setDialog("addBookmark", open)}
        onCreate={props.onCreateBookmark}
        busy={dialogBusy}
        error={dialogError}
      />
      <InkeepConsoleEditBookmarkDialog
        open={dialogs.editBookmarkId !== null}
        folders={folders.tree}
        value={bookmarkDraft}
        description={editBookmarkDescription}
        onValueChange={props.onBookmarkDraftChange}
        onDescriptionChange={props.onEditBookmarkDescriptionChange}
        onOpenChange={(open) => {
          if (!open) setDialog("editBookmarkId", null);
        }}
        onSave={(patch) => {
          if (dialogs.editBookmarkId) props.onSaveBookmark(dialogs.editBookmarkId, patch);
        }}
        busy={dialogBusy}
        error={dialogError}
      />
      <InkeepConsoleDeleteConfirmation
        target={deleteTarget}
        busy={dialogBusy}
        error={dialogError}
        onOpenChange={(open) => {
          if (!open) onDialogsChange({ ...dialogs, deletePinId: null, deleteBookmarkId: null, deleteFolder: null });
        }}
        onConfirm={(target) => {
          if (target.kind === "pin") props.onDeletePin(target.id);
          else if (target.kind === "bookmark") props.onDeleteBookmark(target.id);
          else props.onDeleteFolder(target.id);
        }}
      />
    </InkeepConsoleShell>
  );
}

export { InkeepConsoleScreen };
export type { InkeepConsoleCreateBoardDraft };
