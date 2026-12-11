import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, Textarea, Select, SegmentedControl, FileDropzone, LinkPreview, TagInput } from "@twodb/blocks";
import { Link2, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import type { Board } from "../lib/inkeep-client";
import { useInkeep } from "../state/InkeepProvider";
import { useAddPinDialog, type CreatePinInput } from "./hooks/useAddPinDialog";

interface AddPinDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  boards: Board[];
  defaultBoardId: string | undefined;
  onCreatePin: (input: CreatePinInput) => Promise<unknown>;
}

/** Add-pin dialog: pin a link (metadata fetched) or upload an image/video directly. */
export function AddPinDialog(props: AddPinDialogProps) {
  const state = useAddPinDialog(props);
  const { client } = useInkeep();
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => {
    if (props.open) {
      void client
        .listTags()
        .then((ts) => setSuggestions(ts.map((t) => t.tag)))
        .catch(() => {});
    }
  }, [props.open, client]);
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add pin</DialogTitle>
          <DialogDescription>Pin a link, or upload an image / video directly.</DialogDescription>
        </DialogHeader>

        <SegmentedControl
          value={state.mode}
          onChange={state.setMode}
          options={[
            { value: "link", label: "Link", icon: <Link2 /> },
            { value: "upload", label: "Upload", icon: <Upload /> },
          ]}
        />

        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void state.submit();
          }}
        >
          {state.mode === "link" ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="pin-url">URL</Label>
                <Input id="pin-url" autoFocus value={state.url} onChange={(e) => state.setUrl(e.target.value)} placeholder="https://example.com/article" />
              </div>
              <LinkPreview
                status={state.preview.status}
                title={state.preview.preview?.title ?? state.preview.preview?.finalUrl}
                description={state.preview.preview?.description}
                siteName={state.preview.preview?.siteName}
                imageSrc={state.preview.preview?.imageDataUri}
                faviconSrc={state.preview.preview?.faviconDataUri}
                error={state.preview.error}
              />
            </>
          ) : (
            <>
              <div className="grid gap-1.5">
                <Label>Media (image or video)</Label>
                <FileDropzone file={state.file} onFile={state.setFile} accept="image/*,video/*" prompt="Click to choose an image or video" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="pin-title">Title (optional)</Label>
                <Input id="pin-title" value={state.title} onChange={(e) => state.setTitle(e.target.value)} placeholder="Caption for this media" />
              </div>
            </>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="pin-board">Board</Label>
            <Select id="pin-board"
              
              value={state.boardId}
              onChange={(e) => state.setBoardId(e.target.value)}
            >
              {props.boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="pin-note">Note (optional)</Label>
            <Textarea id="pin-note" value={state.note} onChange={(e) => state.setNote(e.target.value)} placeholder="Why this matters…" rows={2} />
          </div>

          <div className="grid gap-1.5">
            <Label>Tags</Label>
            <TagInput tags={state.tags} onChange={state.setTags} suggestions={suggestions} />
          </div>

          {state.error && <p className="text-sm text-destructive">{state.error}</p>}

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!state.canSubmit}>
              {state.busy ? "Saving…" : state.mode === "link" ? "Pin it" : "Upload"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
