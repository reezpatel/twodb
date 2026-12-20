import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Select } from "../../design-elements/atoms/select/select";
import { Text } from "../../ui/text/text";
import { InkeepConsoleAddPinDialog, inkeepConsoleEmptyPinForm } from "./add-pin-dialog";
import { InkeepConsoleAddBookmarkDialog, InkeepConsoleEditBookmarkDialog, inkeepConsoleEmptyBookmarkDraft } from "./bookmark-dialogs";
import { InkeepConsoleCreateBoardDialog } from "./create-board-dialog";
import { InkeepConsoleDeleteConfirmation } from "./delete-confirmation";
import { InkeepConsoleEditPinDialog } from "./pin-dialogs";
import { inkeepConsoleBoards, inkeepConsoleFavicon, inkeepConsoleFolderTree, inkeepConsoleSvg } from "./fixtures";
import type { InkeepConsoleBookmarkDraft, InkeepConsoleEditPinValue } from "./types";

const meta = { title: "Blocks/Inkeep/Console/Dialogs", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

type DialogKind = "board" | "add-pin" | "edit-pin" | "add-bookmark" | "edit-bookmark" | "delete";
const noop = () => {};
const editPin: InkeepConsoleEditPinValue = {
  title: "Designing a calmer internet",
  description: "Notes on software that helps people keep what matters.",
  note: "Revisit the section about intentional defaults.",
  tags: ["design", "reading"],
  boardId: "board-design",
};

/** A single editable dialog playground replaces dozens of static open-modal stories. */
export const Dialogs: Story = {
  render: function Render() {
    const [kind, setKind] = React.useState<DialogKind>("add-pin");
    const [board, setBoard] = React.useState({ name: "Design inspiration", description: "Interfaces, typography and thoughtful details." });
    const [pin, setPin] = React.useState({ ...inkeepConsoleEmptyPinForm, boardId: "board-design", url: "https://example.com/articles/calm" });
    const [editPinValue, setEditPinValue] = React.useState(editPin);
    const [bookmark, setBookmark] = React.useState<InkeepConsoleBookmarkDraft>({
      ...inkeepConsoleEmptyBookmarkDraft,
      url: "https://example.com/articles/calm",
      title: "Designing a calmer internet",
      folderId: "folder-research",
    });
    const [description, setDescription] = React.useState("Patterns for calmer, more durable personal software.");
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-paper p-8 font-sans text-ink">
        <Text variant="heading" weight="medium">
          Console dialogs
        </Text>
        <div className="flex items-center gap-2">
          <Text variant="caption">Dialog</Text>
          <Select
            value={kind}
            onValueChange={(value) => setKind(value as DialogKind)}
            aria-label="Dialog type"
            options={[
              { value: "board", label: "Create board" },
              { value: "add-pin", label: "Add pin" },
              { value: "edit-pin", label: "Edit pin" },
              { value: "add-bookmark", label: "Add bookmark" },
              { value: "edit-bookmark", label: "Edit bookmark" },
              { value: "delete", label: "Delete confirmation" },
            ]}
          />
        </div>
        <InkeepConsoleCreateBoardDialog open={kind === "board"} value={board} onValueChange={setBoard} onOpenChange={noop} onCreate={noop} />
        <InkeepConsoleAddPinDialog
          open={kind === "add-pin"}
          boards={inkeepConsoleBoards}
          value={pin}
          onValueChange={setPin}
          onOpenChange={noop}
          onCreate={noop}
          tagSuggestions={["design", "reading"]}
          preview={{
            status: "ok",
            metadata: {
              title: "Designing a calmer internet",
              description: "Notes on software that helps people keep what matters.",
              siteName: "Example",
              imageSrc: inkeepConsoleSvg("#52525b", "Calm software"),
              faviconSrc: inkeepConsoleFavicon("#52525b", "E"),
            },
          }}
        />
        <InkeepConsoleEditPinDialog
          open={kind === "edit-pin"}
          sourceUrl="https://example.com/articles/calm"
          boards={inkeepConsoleBoards}
          value={editPinValue}
          onValueChange={setEditPinValue}
          onOpenChange={noop}
          onSave={noop}
        />
        <InkeepConsoleAddBookmarkDialog
          open={kind === "add-bookmark"}
          folders={inkeepConsoleFolderTree}
          value={bookmark}
          onValueChange={setBookmark}
          onOpenChange={noop}
          onCreate={noop}
        />
        <InkeepConsoleEditBookmarkDialog
          open={kind === "edit-bookmark"}
          folders={inkeepConsoleFolderTree}
          value={bookmark}
          description={description}
          onValueChange={setBookmark}
          onDescriptionChange={setDescription}
          onOpenChange={noop}
          onSave={noop}
        />
        <InkeepConsoleDeleteConfirmation
          target={kind === "delete" ? { kind: "bookmark", id: "bookmark-calm", name: "Designing a calmer internet" } : null}
          onOpenChange={noop}
          onConfirm={noop}
        />
      </div>
    );
  },
};
