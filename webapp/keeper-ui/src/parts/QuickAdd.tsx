import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Attachments, Badge, Button, Field, FormDialog, Input, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { Bookmark, Link2, ListPlus, Paperclip, Pin, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { checkedNote, checkedTags, checkedTitle, checkedUrl, flattenFolders, folderTree } from "../domain.ts";
import { useKeeper } from "../context.tsx";
import { useLibrary, useRefresh, useStart } from "../hooks.ts";
import type { BookmarkId, BookmarkValues, FolderId, MetadataPreview, PinId, PinValues } from "../types.ts";
import { TagsField } from "./TagsField.tsx";
import { reportPinAttachmentFailures } from "./pending-pin-attachments.ts";

export type QuickAddMode = "bookmark" | "pin";
export function QuickAddDialog({ onClose, initialMode = "bookmark", initialBoard, initialFolder, initialUrl = "" }: { onClose: () => void; initialMode?: QuickAddMode; initialBoard?: string; initialFolder?: string | null; initialUrl?: string }) {
  const { data, demo } = useKeeper();
  const start = useStart();
  const library = useLibrary();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [mode, setMode] = useState<QuickAddMode>(initialMode);
  const [kind, setKind] = useState<"link" | "note">("link");
  const [url, setUrl] = useState(initialUrl);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [board, setBoard] = useState(initialBoard ?? start.data?.preference?.default_board_id ?? "");
  const [section, setSection] = useState("");
  const [folder, setFolder] = useState(initialFolder ?? start.data?.preference?.default_folder_id ?? "");
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState("");
  const [files, setFiles] = useState<{ id: string; file: File }[]>([]);
  const [fileError, setFileError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<MetadataPreview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const request = useRef(0);
  const boards = (start.data?.boards ?? []).filter((item) => !item.board.archived);
  const selectedBoard = boards.find((item) => item.board.id === board);

  useEffect(() => { if (!board && boards[0]) setBoard(boards[0].board.id); }, [board, boards]);
  useEffect(() => {
    setPreview(null); setPreviewError("");
    if (mode !== "bookmark" && kind === "note") setKind("link");
  }, [url, mode, kind]);

  const loadPreview = async () => {
    let checked: string;
    try { checked = checkedUrl(url); } catch (cause) { setPreviewError(messageOf(cause)); return; }
    const own = ++request.current;
    setPreviewing(true); setPreviewError("");
    try { const value = await data.preview(checked); if (request.current === own) setPreview(value); }
    catch (cause) { if (request.current === own) setPreviewError(messageOf(cause)); }
    finally { if (request.current === own) setPreviewing(false); }
  };

  const save = async () => {
    setError("");
    let checked = { title: "", note: "", tags: [] as string[], url: "" };
    try {
      checked = { title: checkedTitle(title), note: checkedNote(note), tags: mode === "pin" ? checkedTags(tags) : [], url: kind === "link" || mode === "bookmark" ? checkedUrl(url) : "" };
      if (mode === "bookmark" && library.error) throw library.error;
      if (mode === "pin" && !board) throw new Error("Choose a board. Keeper never silently falls back to another board.");
    } catch (cause) { setError(messageOf(cause)); return; }
    setBusy(true);
    try {
      if (mode === "bookmark") {
        const id = newId<"BookmarkRow">() as BookmarkId;
        const values: BookmarkValues = { folder: (folder || null) as FolderId | null, title: checked.title, note: checked.note, url: checked.url, tags: [] };
        await data.createBookmark(id, values);
        toast(demo ? "Saved to the labelled demo library." : "Bookmark saved. Metadata may still be pending.");
        await refresh();
        onClose();
        void navigate(`/bookmarks/${id}`);
      } else {
        const id = newId<"PinRow">() as PinId;
        const values: PinValues = { kind, section: (section || null) as PinValues["section"], ...checked };
        const boardId = board as import("../types.ts").BoardId;
        await data.createPin(boardId, id, values);
        const failed: File[] = [];
        let uploaded = 0;
        for (const item of files) {
          setUpload(`Uploading ${item.file.name} · ${uploaded + failed.length + 1} of ${files.length}`);
          try {
            await data.addPinAttachment(boardId, id, newId<"PinAttachmentRow">() as import("../types.ts").PinAttachmentRow["id"], item.file, item.file.name, item.file.type || "application/octet-stream");
            uploaded += 1;
          } catch (cause) {
            console.warn(`Quick Add could not upload ${item.file.name}: ${messageOf(cause)}`);
            failed.push(item.file);
          }
        }
        setUpload("");
        await refresh();
        if (failed.length) {
          const count = failed.length;
          reportPinAttachmentFailures(boardId, id, failed);
          toast(`The pin and ${uploaded} of ${files.length} attachments were saved. Retry ${count === 1 ? "the failed file" : `${count} failed files`} on the pin.`, { tone: "error" });
        } else {
          reportPinAttachmentFailures(boardId, id, []);
          toast(demo ? `Saved to the labelled demo board${files.length ? ` with ${files.length} attachments` : ""}.` : `Pin saved${files.length ? ` with ${files.length} ${files.length === 1 ? "attachment" : "attachments"}` : ""}. Metadata may still be pending.`);
        }
        onClose();
        void navigate(`/boards/${board}/pins/${id}`);
      }
    } catch (cause) { setError(messageOf(cause)); }
    finally { setBusy(false); }
  };

  const chooseFiles = (chosen: File[]) => {
    setFileError("");
    if (chosen.some((file) => file.size < 1 || file.size > 25 * 1024 * 1024)) {
      setFileError("Each attachment must contain 1 byte to 25 MiB.");
      return;
    }
    const known = new Set(files.map(({ file }) => `${file.name}:${file.lastModified}:${file.size}`));
    const unique = chosen.filter((file) => !known.has(`${file.name}:${file.lastModified}:${file.size}`));
    if (files.length + unique.length > 20) {
      setFileError("A pin can have at most 20 attachments.");
      return;
    }
    setFiles((current) => [...current, ...unique.map((file) => ({ id: `${file.name}:${file.lastModified}:${file.size}`, file }))]);
    if (fileInput.current) fileInput.current.value = "";
  };

  const folderOptions = library.data ? [{ value: "", label: "Unsorted" }, ...flattenFolders(folderTree(library.data.folders)).map(({ folder: f, depth }) => ({ value: f.id as string, label: `${"— ".repeat(Math.min(depth, 8))}${f.name}`, text: f.name }))] : [{ value: "", label: "Unsorted" }];
  return (
    <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title="Save to Keeper" description="A bookmark and a board pin are independent. This form creates only the destination you choose." size="lg" submitLabel={mode === "bookmark" ? "Save bookmark" : "Save pin"} busy={busy} error={error} errorExtra={upload ? <Text variant="caption">{upload}</Text> : null} onSubmit={() => void save()}>
      <Stack gap="md">
        {demo ? <Alert tone="info" title="Labelled demo">This saves only to in-memory demo data. It is not sent to your TwoDB hub.</Alert> : null}
        <div role="group" aria-label="Save destination" className="grid grid-cols-2 gap-2">
          <Button type="button" variant={mode === "bookmark" ? "selected" : "outline"} size="lg" onClick={() => setMode("bookmark")}><Bookmark /> Private bookmark</Button>
          <Button type="button" variant={mode === "pin" ? "selected" : "outline"} size="lg" onClick={() => setMode("pin")}><Pin /> Board pin</Button>
        </div>
        {mode === "pin" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Board" hint="No automatic fallback board"><Select value={board} onValueChange={(value) => { setBoard(value); setSection(""); }} options={boards.map((item) => ({ value: item.board.id as string, label: item.board.name, description: item.board.kind }))} placeholder="Choose a board" /></Field>
            <Field label="Section"><Select value={section} onValueChange={setSection} options={[{ value: "", label: "Top level" }, ...(selectedBoard?.sections ?? []).filter((s) => !s.archived).map((s) => ({ value: s.id as string, label: s.name }))]} /></Field>
            <Field label="Pin kind" hint={!demo && kind === "note" ? "Note pins use the checked keeper.edit transaction; link pins use keeper.pin.add." : undefined}><Select value={kind} onValueChange={(value) => setKind(value as "link" | "note")} options={[{ value: "link", label: "Link pin", icon: <Link2 /> }, { value: "note", label: "Note pin", icon: <ListPlus /> }]} /></Field>
          </div>
        ) : <Field label="Folder" error={library.error ? messageOf(library.error) : undefined}><Select value={folder} onValueChange={setFolder} searchable={folderOptions.length > 10} options={folderOptions} disabled={!library.data} /></Field>}
        {mode === "pin" ? <Field label="Attachments" htmlFor="keeper-quick-add-attachments" hint="Optional · up to 20 files · 25 MiB each. Files upload after the pin is created." error={fileError || undefined}>
          <Stack gap="sm">
            <input ref={fileInput} id="keeper-quick-add-attachments" aria-label="Choose pin attachments" className="sr-only" type="file" multiple tabIndex={-1} onChange={(event) => chooseFiles(Array.from(event.target.files ?? []))} />
            <Button type="button" variant="outline" size="sm" className="w-fit" disabled={busy || files.length >= 20} onClick={() => fileInput.current?.click()}><Paperclip /> Add files</Button>
            {files.length ? <Attachments aria-label="Selected pin attachments" items={files.map(({ id, file }) => ({ id, name: file.name, kind: file.type === "application/pdf" ? "pdf" : file.type.startsWith("image/") ? "image" : "file", size: file.size < 1024 ? `${file.size} B` : `${(file.size / 1024).toFixed(1)} KiB` }))} onRemove={(id) => setFiles((current) => current.filter((file) => file.id !== id))} /> : null}
          </Stack>
        </Field> : null}
        {mode === "bookmark" || kind === "link" ? (
          <Field label="URL" hint="Only absolute HTTP(S) URLs without embedded credentials">
            <Input type="url" inputMode="url" autoComplete="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/article" required autoFocus={!initialUrl} />
          </Field>
        ) : null}
        {mode === "bookmark" || kind === "link" ? (
          <div className="rounded-md border border-outline bg-elevation-2 p-3">
            <Stack direction="row" align="center" justify="between" gap="sm" wrap>
              <div><Text variant="subheading">Optional text preview</Text><Text variant="hint">Saving stays available if preview is slow or fails. No images are exposed before save.</Text></div>
              <Button type="button" size="sm" variant="outline" loading={previewing} disabled={!url.trim()} onClick={() => void loadPreview()}><Sparkles /> Preview</Button>
            </Stack>
            {previewError ? <Text role="alert" variant="danger" className="mt-2">{previewError}</Text> : null}
            {preview ? <div className="mt-3 border-t border-outline pt-3"><Text type="body-bold">{preview.suggested_title || preview.title || "No title suggested"}</Text><Text variant="caption">{preview.site_name} · {preview.final_url}</Text>{preview.suggested_title ? <Button type="button" size="sm" variant="link" className="mt-1 px-0" onClick={() => setTitle(preview.suggested_title)}>Use as my title</Button> : null}</div> : null}
          </div>
        ) : null}
        <Field label="Your title" hint={kind === "note" && mode === "pin" ? "Optional; the first note line is used when blank" : "Optional; fetched title or URL host is used when blank"}><Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={1024} /></Field>
        <Field label="Note"><Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={4} placeholder="Why is this worth keeping?" /></Field>
        {mode === "pin" ? <TagsField value={tags} onChange={setTags} suggestions={[]} /> : null}
        <Badge size="sm" className="w-fit" icon={mode === "bookmark" ? <Bookmark /> : <Pin />}>{mode === "bookmark" ? "Private to you" : `Visible to ${selectedBoard?.members.length ?? 1} board ${(selectedBoard?.members.length ?? 1) === 1 ? "member" : "members"}`}</Badge>
      </Stack>
    </FormDialog>
  );
}
