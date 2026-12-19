import { Loader2 } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Input } from "../../design-elements/atoms/input/input";
import { Select } from "../../design-elements/atoms/select/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog/dialog";
import { Field } from "../../ui/field/field";
import { Textarea } from "../../ui/form/textarea";
import type { FolderTreeNode } from "../folder-tree";
import type { InkeepConsoleBookmarkDraft, InkeepConsoleCreateBookmarkInput, InkeepConsoleEditBookmarkPatch } from "./types";

export const inkeepConsoleEmptyBookmarkDraft: InkeepConsoleBookmarkDraft = { title: "", url: "", folderId: null };

function folderOptions(tree: FolderTreeNode[], depth = 0): { value: string; label: string }[] {
  return tree.flatMap((folder) => [{ value: folder.id, label: `${"— ".repeat(depth)}${folder.name}` }, ...folderOptions(folder.children, depth + 1)]);
}

export interface InkeepConsoleBookmarkFormProps {
  value: InkeepConsoleBookmarkDraft;
  folders: FolderTreeNode[];
  onValueChange: (value: InkeepConsoleBookmarkDraft) => void;
  busy?: boolean;
  includeTitle?: boolean;
  includeDescription?: boolean;
  description?: string;
  onDescriptionChange?: (description: string) => void;
  idPrefix: string;
}

/** Shared form fields; add and edit dialogs choose their own descriptions and submit payload. */
function InkeepConsoleBookmarkForm({
  value,
  folders,
  onValueChange,
  busy,
  includeTitle,
  includeDescription,
  description = "",
  onDescriptionChange,
  idPrefix,
}: InkeepConsoleBookmarkFormProps) {
  return (
    <>
      {includeTitle ? (
        <Field label="Title" htmlFor={`${idPrefix}-title`}>
          <Input id={`${idPrefix}-title`} value={value.title} onChange={(event) => onValueChange({ ...value, title: event.target.value })} disabled={busy} />
        </Field>
      ) : null}
      <Field label="URL" htmlFor={`${idPrefix}-url`}>
        <Input
          id={`${idPrefix}-url`}
          autoFocus={!includeTitle}
          value={value.url}
          onChange={(event) => onValueChange({ ...value, url: event.target.value })}
          placeholder="https://example.com"
          disabled={busy}
        />
      </Field>
      {includeDescription ? (
        <Field label="Description" htmlFor={`${idPrefix}-description`}>
          <Textarea
            id={`${idPrefix}-description`}
            rows={3}
            value={description}
            onChange={(event) => onDescriptionChange?.(event.target.value)}
            disabled={busy}
          />
        </Field>
      ) : null}
      <Field label="Folder" htmlFor={`${idPrefix}-folder`}>
        <Select
          id={`${idPrefix}-folder`}
          aria-label="Folder"
          value={value.folderId ?? ""}
          onValueChange={(folderId) => onValueChange({ ...value, folderId: folderId || null })}
          options={[{ value: "", label: "Unfiled" }, ...folderOptions(folders)]}
          disabled={busy}
        />
      </Field>
    </>
  );
}

export interface InkeepConsoleAddBookmarkDialogProps {
  open: boolean;
  folders: FolderTreeNode[];
  value: InkeepConsoleBookmarkDraft;
  busy?: boolean;
  error?: string | null;
  onValueChange: (value: InkeepConsoleBookmarkDraft) => void;
  onOpenChange: (open: boolean) => void;
  onCreate: (input: InkeepConsoleCreateBookmarkInput) => void;
}

function InkeepConsoleAddBookmarkDialog({ open, folders, value, busy, error, onValueChange, onOpenChange, onCreate }: InkeepConsoleAddBookmarkDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add bookmark</DialogTitle>
          <DialogDescription>Paste a URL — Inkeep fetches its title and favicon.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.url.trim() && !busy) onCreate({ url: value.url.trim(), folderId: value.folderId });
          }}
        >
          <InkeepConsoleBookmarkForm idPrefix="inkeep-add-bookmark" value={value} folders={folders} onValueChange={onValueChange} busy={busy} />
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!value.url.trim() || busy}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {busy ? "Saving…" : "Save bookmark"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface InkeepConsoleEditBookmarkDialogProps extends Omit<InkeepConsoleAddBookmarkDialogProps, "onCreate"> {
  description: string;
  onDescriptionChange: (description: string) => void;
  onSave: (patch: InkeepConsoleEditBookmarkPatch) => void;
}

function InkeepConsoleEditBookmarkDialog({
  open,
  folders,
  value,
  description,
  busy,
  error,
  onValueChange,
  onDescriptionChange,
  onOpenChange,
  onSave,
}: InkeepConsoleEditBookmarkDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>Edit bookmark</DialogTitle>
          <DialogDescription className="truncate">{value.url}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) onSave({ folderId: value.folderId, title: value.title.trim() || null, url: value.url.trim(), description: description.trim() || null });
          }}
        >
          <InkeepConsoleBookmarkForm
            idPrefix="inkeep-edit-bookmark"
            value={value}
            folders={folders}
            onValueChange={onValueChange}
            busy={busy}
            includeTitle
            includeDescription
            description={description}
            onDescriptionChange={onDescriptionChange}
          />
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!value.url.trim() || busy}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export { InkeepConsoleAddBookmarkDialog, InkeepConsoleBookmarkForm, InkeepConsoleEditBookmarkDialog };
