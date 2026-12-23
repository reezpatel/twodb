import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { InkeepConsoleScreen, type InkeepConsoleScreenProps } from "./console-screen";
import { inkeepConsoleClosedDialogs, type InkeepConsoleDialogState, type InkeepConsoleView } from "./types";
import {
  inkeepConsoleBoards,
  inkeepConsoleBookmarks,
  inkeepConsoleDeletedItems,
  inkeepConsoleFolderTree,
  inkeepConsolePinDetails,
  inkeepConsolePins,
  inkeepConsoleTags,
} from "./fixtures";
import { inkeepConsoleEmptyPinForm } from "./add-pin-dialog";
import { inkeepConsoleEmptyBookmarkDraft } from "./bookmark-dialogs";

const meta = {
  title: "Blocks/Inkeep/Console/Screens",
  component: InkeepConsoleScreen,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof InkeepConsoleScreen>;
export default meta;
type Story = StoryObj;

const noop = () => {};
const asyncNoop = async () => {};

function baseProps(overrides: Partial<InkeepConsoleScreenProps> = {}): InkeepConsoleScreenProps {
  return {
    view: { kind: "all" },
    boards: inkeepConsoleBoards,
    pins: inkeepConsolePins,
    pinDetails: inkeepConsolePinDetails,
    tags: inkeepConsoleTags,
    bookmarks: inkeepConsoleBookmarks,
    folders: { tree: inkeepConsoleFolderTree, totalCount: inkeepConsoleBookmarks.length },
    deletedItems: inkeepConsoleDeletedItems,
    settings: { defaultBoardId: null },
    onNavigate: noop,
    onDialogsChange: noop,
    onSelectTag: noop,
    onOpenPin: noop,
    onClosePin: noop,
    onRetrySelectedPin: noop,
    onCreateBoardDraftChange: noop,
    onCreateBoard: noop,
    onPinFormChange: noop,
    onCreatePin: noop,
    onEditPinValueChange: noop,
    onSavePin: noop,
    onDeletePin: noop,
    onSelectBookmarkFolder: noop,
    onCreateFolder: asyncNoop,
    onRenameFolder: asyncNoop,
    onDeleteFolder: noop,
    onBookmarkDraftChange: noop,
    onCreateBookmark: noop,
    onEditBookmarkDescriptionChange: noop,
    onSaveBookmark: noop,
    onDeleteBookmark: noop,
    onToggleDeleted: noop,
    onToggleAllDeleted: noop,
    onRestoreDeleted: noop,
    onPurgeDeleted: noop,
    onDefaultBoardChange: noop,
    onSaveSettings: noop,
    ...overrides,
  };
}

/** An interactive local harness demonstrates the controlled contract without a backend. */
function ConsoleHarness({ initialView = { kind: "all" }, ...overrides }: Partial<InkeepConsoleScreenProps> & { initialView?: InkeepConsoleView }) {
  const [view, setView] = React.useState<InkeepConsoleView>(initialView);
  const [selectedPinId, setSelectedPinId] = React.useState<string | null>(
    () => overrides.selectedPinId ?? new URLSearchParams(window.location.search).get("pin"),
  );
  React.useEffect(() => {
    const onPopState = () => setSelectedPinId(new URLSearchParams(window.location.search).get("pin"));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  const [dialogs, setDialogs] = React.useState<InkeepConsoleDialogState>(overrides.dialogs ?? inkeepConsoleClosedDialogs);
  const [activeTag, setActiveTag] = React.useState<string | undefined>(overrides.activeTag);
  const [bookmarkSelection, setBookmarkSelection] = React.useState<import("../folder-tree").FolderSelection>(overrides.bookmarkSelection ?? "all");
  const [selected, setSelected] = React.useState<readonly string[]>(overrides.deletedSelectedIds ?? []);
  const [boardDraft, setBoardDraft] = React.useState({ name: "", description: "" });
  const [createFolderDraft, setCreateFolderDraft] = React.useState({ name: "", parentId: null as string | null });
  const [renameFolderDraft, setRenameFolderDraft] = React.useState({ id: "", name: "" });
  const [pinForm, setPinForm] = React.useState(overrides.pinForm ?? { ...inkeepConsoleEmptyPinForm, boardId: inkeepConsoleBoards[0]!.id });
  const [bookmarkDraft, setBookmarkDraft] = React.useState(overrides.bookmarkDraft ?? inkeepConsoleEmptyBookmarkDraft);
  const [description, setDescription] = React.useState(overrides.editBookmarkDescription ?? "");
  const [editPinValue, setEditPinValue] = React.useState<NonNullable<InkeepConsoleScreenProps["editPinValue"]>>(
    overrides.editPinValue ?? {
      title: inkeepConsolePins[0]!.title,
      description: inkeepConsolePins[0]!.description ?? "",
      note: inkeepConsolePins[0]!.note ?? "",
      tags: inkeepConsolePins[0]!.tags,
      boardId: "board-design",
    },
  );
  const [defaultBoardId, setDefaultBoardId] = React.useState(overrides.settings?.defaultBoardId ?? null);
  const props = baseProps({
    ...overrides,
    view,
    dialogs,
    activeTag,
    bookmarkSelection,
    deletedSelectedIds: selected,
    settings: { ...overrides.settings, defaultBoardId },
    selectedPinId,
    selectedPinLoading: overrides.selectedPinLoading,
    selectedPinError: overrides.selectedPinError,
    onOpenPin: (id) => {
      setSelectedPinId(id);
      const url = new URL(window.location.href);
      url.searchParams.set("pin", id);
      window.history.pushState({}, "", url);
    },
    onClosePin: () => {
      setSelectedPinId(null);
      const url = new URL(window.location.href);
      url.searchParams.delete("pin");
      window.history.pushState({}, "", url);
    },
    createBoardDraft: boardDraft,
    createFolderDraft,
    renameFolderDraft,
    onCreateFolderDraftChange: setCreateFolderDraft,
    onRenameFolderDraftChange: setRenameFolderDraft,
    pinForm,
    bookmarkDraft,
    editBookmarkDescription: description,
    editPinValue,
    onEditPinValueChange: setEditPinValue,
    onNavigate: (next) => {
      setView(next);
      if (next.kind === "bookmarks") setBookmarkSelection("all");
    },
    onDialogsChange: setDialogs,
    onSelectTag: setActiveTag,
    onSelectBookmarkFolder: setBookmarkSelection,
    onCreateBoardDraftChange: setBoardDraft,
    onPinFormChange: setPinForm,
    onBookmarkDraftChange: setBookmarkDraft,
    onEditBookmarkDescriptionChange: setDescription,
    onToggleDeleted: (item, checked) =>
      setSelected((current) => (checked ? [...current.filter((id) => id !== item.id), item.id] : current.filter((id) => id !== item.id))),
    onToggleAllDeleted: (checked) => setSelected(checked ? inkeepConsoleDeletedItems.map((item) => item.id) : []),
    onDefaultBoardChange: setDefaultBoardId,
    onSaveSettings: noop,
  });
  return <InkeepConsoleScreen {...props} />;
}

/** One interactive story with representative destinations and states. */
export const Screens: Story = {
  render: () => (
    <div className="grid gap-8 bg-paper p-6 font-sans text-ink">
      <section className="grid gap-2">
        <h2 className="text-sm font-medium text-ink">All pins · interactive playground</h2>
        <div className="h-[700px] overflow-hidden border border-outline">
          <ConsoleHarness />
        </div>
      </section>
      <div className="grid gap-8 xl:grid-cols-2">
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Selected board</h2>
          <div className="h-[600px] overflow-hidden border border-outline">
            <ConsoleHarness initialView={{ kind: "board", boardId: "board-design" }} pins={inkeepConsolePins.slice(0, 3)} />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Loading</h2>
          <div className="h-[600px] overflow-hidden border border-outline">
            <ConsoleHarness pins={[]} pinsLoading />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Empty board</h2>
          <div className="h-[600px] overflow-hidden border border-outline">
            <ConsoleHarness initialView={{ kind: "board", boardId: "board-design" }} pins={[]} />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Load error</h2>
          <div className="h-[600px] overflow-hidden border border-outline">
            <ConsoleHarness pins={[]} pinsError="Couldn’t load this board." />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Narrow layout · pin details page</h2>
          <div className="h-[680px] overflow-hidden border border-outline">
            <ConsoleHarness selectedPinId="pin-calm" />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Pin inspector · loading</h2>
          <div className="h-[600px] overflow-hidden border border-outline">
            <ConsoleHarness selectedPinId="pin-calm" selectedPinLoading />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Pin inspector · missing pin</h2>
          <div className="h-[600px] overflow-hidden border border-outline">
            <ConsoleHarness selectedPinId="pin-missing" selectedPinError="This pin could not be found. It may have been deleted." />
          </div>
        </section>
      </div>
      <section className="grid gap-2">
        <h2 className="text-sm font-medium text-ink">Bookmarks · nested folders</h2>
        <div className="h-[700px] overflow-hidden border border-outline">
          <ConsoleHarness
            initialView={{ kind: "bookmarks" }}
            bookmarkSelection="folder-research"
            bookmarks={inkeepConsoleBookmarks.filter((bookmark) => bookmark.folderId === "folder-research")}
          />
        </div>
      </section>
      <div className="grid gap-8 xl:grid-cols-2">
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Bookmarks · empty</h2>
          <div className="h-[500px] overflow-hidden border border-outline">
            <ConsoleHarness initialView={{ kind: "bookmarks" }} bookmarks={[]} />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Bookmarks · error</h2>
          <div className="h-[500px] overflow-hidden border border-outline">
            <ConsoleHarness initialView={{ kind: "bookmarks" }} bookmarks={[]} bookmarksError="Couldn’t load bookmarks." />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Deleted · mixed and selectable</h2>
          <div className="h-[600px] overflow-hidden border border-outline">
            <ConsoleHarness initialView={{ kind: "deleted" }} />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Deleted · empty</h2>
          <div className="h-[500px] overflow-hidden border border-outline">
            <ConsoleHarness initialView={{ kind: "deleted" }} deletedItems={[]} />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Settings · default board</h2>
          <div className="h-[500px] overflow-hidden border border-outline">
            <ConsoleHarness initialView={{ kind: "settings" }} />
          </div>
        </section>
        <section className="grid gap-2">
          <h2 className="text-sm font-medium text-ink">Settings · saving error</h2>
          <div className="h-[500px] overflow-hidden border border-outline">
            <ConsoleHarness initialView={{ kind: "settings" }} settings={{ defaultBoardId: null, error: "Couldn’t update the default board." }} />
          </div>
        </section>
      </div>
    </div>
  ),
};
