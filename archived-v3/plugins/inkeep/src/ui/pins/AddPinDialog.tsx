import { InkeepConsoleAddPinDialog, type InkeepConsoleCreatePinInput, type InkeepConsoleLinkPreviewState } from "@twodb/blocks";
import { useEffect, useMemo, useState } from "react";
import type { Board } from "../lib/inkeep-client";
import { useInkeep } from "../state/InkeepProvider";
import { useAddPinDialog, type CreatePinInput } from "./hooks/useAddPinDialog";

interface AddPinDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  boards: Board[];
  defaultBoardId: string | undefined;
  onCreatePin: (input: CreatePinInput) => Promise<unknown>;
  onCreatePinFromFiles: (input: CreatePinInput, files: File[]) => Promise<unknown>;
}

/** Add-pin adapter: form state, metadata RPCs, and direct uploads stay in production hooks. */
export function AddPinDialog(props: AddPinDialogProps) {
  const state = useAddPinDialog(props);
  const { client } = useInkeep();
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => {
    if (props.open) {
      void client
        .listTags()
        .then((tags) => setSuggestions(tags.map((tag) => tag.tag)))
        .catch(() => {});
    }
  }, [props.open, client]);

  const value = useMemo(
    () => ({
      mode: state.mode,
      url: state.url,
      title: state.title,
      boardId: state.boardId,
      note: state.note,
      tags: state.tags,
      files: state.files,
    }),
    [state.mode, state.url, state.title, state.boardId, state.note, state.tags, state.files],
  );
  const preview: InkeepConsoleLinkPreviewState = {
    status: state.preview.status,
    error: state.preview.error,
    metadata: state.preview.preview
      ? {
          title: state.preview.preview.title ?? state.preview.preview.finalUrl,
          description: state.preview.preview.description,
          siteName: state.preview.preview.siteName,
          imageSrc: state.preview.preview.imageDataUri,
          faviconSrc: state.preview.preview.faviconDataUri,
        }
      : null,
  };

  return (
    <InkeepConsoleAddPinDialog
      open={props.open}
      boards={props.boards}
      value={value}
      preview={preview}
      tagSuggestions={suggestions}
      busy={state.busy}
      error={state.error}
      onValueChange={(next) => {
        if (next.mode !== state.mode) state.setMode(next.mode);
        if (next.url !== state.url) state.setUrl(next.url);
        if (next.title !== state.title) state.setTitle(next.title);
        if (next.boardId !== state.boardId) state.setBoardId(next.boardId);
        if (next.note !== state.note) state.setNote(next.note);
        if (next.tags !== state.tags) state.setTags(next.tags);
        if (next.files !== state.files) state.setFiles(next.files);
      }}
      onOpenChange={props.onOpenChange}
      onCreate={(input: InkeepConsoleCreatePinInput) => void state.submit(input)}
    />
  );
}
