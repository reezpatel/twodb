import { Link2, Loader2, Upload } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Input } from "../../design-elements/atoms/input/input";
import { Select } from "../../design-elements/atoms/select/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog/dialog";
import { Field } from "../../ui/field/field";
import { FileDropzone } from "../../ui/file-dropzone/file-dropzone";
import { Textarea } from "../../ui/form/textarea";
import { SegmentedControl } from "../../ui/segmented-control/segmented-control";
import { TagInput } from "../../ui/tag-input/tag-input";
import { LinkPreview } from "../pin-detail";
import type { InkeepConsoleBoard, InkeepConsoleCreatePinInput, InkeepConsoleLinkPreviewState, InkeepConsolePinForm } from "./types";

export const inkeepConsoleEmptyPinForm: InkeepConsolePinForm = {
  mode: "link",
  url: "",
  title: "",
  boardId: "",
  note: "",
  tags: [],
  files: [],
};

export interface InkeepConsoleAddPinDialogProps {
  open: boolean;
  boards: InkeepConsoleBoard[];
  value: InkeepConsolePinForm;
  preview: InkeepConsoleLinkPreviewState;
  tagSuggestions?: string[];
  busy?: boolean;
  error?: string | null;
  onValueChange: (value: InkeepConsolePinForm) => void;
  onOpenChange: (open: boolean) => void;
  onCreate: (input: InkeepConsoleCreatePinInput) => void;
}

/** Add a link with live metadata or upload one/more files; all metadata is supplied by the host. */
function InkeepConsoleAddPinDialog({
  open,
  boards,
  value,
  preview,
  tagSuggestions = [],
  busy,
  error,
  onValueChange,
  onOpenChange,
  onCreate,
}: InkeepConsoleAddPinDialogProps) {
  const patch = (next: Partial<InkeepConsolePinForm>) => onValueChange({ ...value, ...next });
  const canSubmit = Boolean(value.boardId) && !busy && (value.mode === "link" ? Boolean(value.url.trim()) : value.files.length > 0);
  const submit = () => {
    if (!canSubmit) return;
    onCreate({
      boardId: value.boardId,
      url: value.mode === "link" ? value.url.trim() : null,
      title: value.mode === "upload" ? value.title.trim() || undefined : undefined,
      note: value.note.trim() || undefined,
      tags: value.tags.length ? value.tags : undefined,
      files: value.mode === "upload" ? value.files : undefined,
    });
  };
  const metadata = preview.metadata;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>Add pin</DialogTitle>
          <DialogDescription>Pin a link, or upload an image / video directly.</DialogDescription>
        </DialogHeader>
        <SegmentedControl
          aria-label="Pin source"
          value={value.mode}
          onChange={(mode) => patch({ mode })}
          options={[
            { value: "link", label: "Link", icon: <Link2 /> },
            { value: "upload", label: "Upload", icon: <Upload /> },
          ]}
        />
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {value.mode === "link" ? (
            <>
              <Field label="URL" htmlFor="inkeep-pin-url">
                <Input
                  id="inkeep-pin-url"
                  autoFocus
                  value={value.url}
                  onChange={(event) => patch({ url: event.target.value })}
                  placeholder="https://example.com/article"
                  disabled={busy}
                />
              </Field>
              <LinkPreview
                status={preview.status}
                title={metadata?.title ?? metadata?.siteName ?? value.url}
                description={metadata?.description}
                siteName={metadata?.siteName}
                imageSrc={metadata?.imageSrc}
                faviconSrc={metadata?.faviconSrc}
                error={preview.error}
              />
            </>
          ) : (
            <>
              <Field label="Media (image or video)">
                <FileDropzone files={value.files} onFiles={(files) => patch({ files })} prompt="Click to choose images, videos or any file" />
              </Field>
              <Field label="Title (optional)" htmlFor="inkeep-pin-title">
                <Input
                  id="inkeep-pin-title"
                  value={value.title}
                  onChange={(event) => patch({ title: event.target.value })}
                  placeholder="Caption for this media"
                  disabled={busy}
                />
              </Field>
            </>
          )}
          <Field label="Board" htmlFor="inkeep-pin-board" error={boards.length === 0 ? "Create a board before adding a pin." : undefined}>
            <Select
              id="inkeep-pin-board"
              aria-label="Board"
              value={value.boardId}
              onValueChange={(boardId) => patch({ boardId })}
              options={boards.map((board) => ({ value: board.id, label: board.name }))}
              placeholder="Choose a board"
              disabled={busy}
            />
          </Field>
          <Field label="Note (optional)" htmlFor="inkeep-pin-note">
            <Textarea
              id="inkeep-pin-note"
              value={value.note}
              onChange={(event) => patch({ note: event.target.value })}
              placeholder="Why this matters…"
              rows={2}
              disabled={busy}
            />
          </Field>
          <Field label="Tags">
            <TagInput tags={value.tags} onChange={(tags) => patch({ tags })} suggestions={tagSuggestions} />
          </Field>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {busy ? "Saving…" : value.mode === "link" ? "Pin it" : "Upload"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export { InkeepConsoleAddPinDialog };
