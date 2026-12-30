import * as React from "react";
import { Plus } from "lucide-react";
import { Attachments } from "../../elements/attachments";
import { IconButton } from "../icon-button";
import { Stack } from "../layout";
import { Text } from "../text";

export interface KeeperAttachment {
  id: string;
  board_id: string;
  pin_id: string;
  file: string;
  name: string;
  kind: string;
  size: number;
  added_by: string;
  created_at: number;
  place: string;
}

export interface KeeperPinAttachmentsProps {
  attachments: KeeperAttachment[];
  onAdd: (file: File, progress: (part: number) => void) => Promise<void>;
  onOpen: (attachment: KeeperAttachment) => Promise<void>;
  onRemove: (attachment: KeeperAttachment) => Promise<void>;
  onRetry?: (file: { id: string; file: File }) => Promise<void>;
  pending?: { id: string; name: string; size: number; kind: string; status: "uploading" | "error"; progress: number; file?: File }[];
  disabled?: boolean;
}

/** Multiple user files on a pin. Bookmarks deliberately do not use this block. */
export function KeeperPinAttachments({ attachments, onAdd, onOpen, onRemove, onRetry, pending: externalPending = [], disabled = false }: KeeperPinAttachmentsProps) {
  const input = React.useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = React.useState<Record<string, { file: File; progress: number }>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const files = attachments.map((row) => ({ id: row.id, name: row.name, size: formatSize(row.size), kind: row.kind === "application/pdf" ? "pdf" as const : row.kind.startsWith("image/") ? "image" as const : "file" as const }));
  const pending = [...externalPending.map((row) => ({ id: row.id, name: row.name, size: row.size < 1024 ? `${row.size} B` : `${(row.size / 1024).toFixed(1)} KiB`, kind: row.kind === "application/pdf" ? "pdf" as const : row.kind.startsWith("image/") ? "image" as const : "file" as const, status: row.status, progress: Math.round(row.progress * 100) })), ...Object.entries(uploads).map(([id, upload]) => ({ id, name: upload.file.name, kind: upload.file.type.startsWith("image/") ? "image" as const : "file" as const, status: "uploading" as const, progress: Math.round(upload.progress * 100) }))];
  const count = files.length + pending.length;
  const add = async (chosen: File[]) => {
    setError("");
    const invalid = chosen.find((file) => file.size < 1 || file.size > 25 * 1024 * 1024);
    if (invalid) { setError(`${invalid.name} is empty or larger than 25 MiB.`); return; }
    if (count + chosen.length > 20) { setError("A pin can have at most 20 attachments."); return; }
    setBusy(true);
    try {
      for (const file of chosen) {
        const id = `${file.name}-${file.lastModified}-${file.size}`;
        setUploads((current) => ({ ...current, [id]: { file, progress: 0 } }));
        try {
          await onAdd(file, (progress) => setUploads((current) => current[id] ? { ...current, [id]: { ...current[id]!, progress } } : current));
        } finally {
          setUploads((current) => { const next = { ...current }; delete next[id]; return next; });
        }
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The attachment could not be saved."); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  };
  const act = async (run: () => Promise<void>) => { setBusy(true); setError(""); try { await run(); } catch (cause) { setError(cause instanceof Error ? cause.message : "The attachment could not be changed."); } finally { setBusy(false); } };
  return <Stack gap="sm" data-slot="keeper-pin-attachments">
    <Stack direction="row" align="center" justify="between"><Text as="h3" type="body-bold">Attachments</Text><IconButton label="Add attachment" size="sm" disabled={disabled || busy || count >= 20} onClick={() => input.current?.click()}><Plus /></IconButton></Stack>
    <input ref={input} type="file" multiple aria-label="Choose pin attachments" className="sr-only" tabIndex={-1} onChange={(event) => void add(Array.from(event.target.files ?? []))} />
    {files.length || pending.length ? <Attachments className="sm:grid-cols-1" items={[...files, ...pending]} onOpen={(id) => { const row = attachments.find((item) => item.id === id); if (row) void act(() => onOpen(row)); }} onRetry={(id) => { const row = externalPending.find((item) => item.id === id && item.status === "error"); if (row?.file && onRetry) void act(() => onRetry({ id: row.id, file: row.file! })); }} onRemove={(id) => { const row = attachments.find((item) => item.id === id); if (row && !busy && !disabled) void act(() => onRemove(row)); }} /> : null}
    {error ? <Text role="alert" variant="danger">{error}</Text> : null}
  </Stack>;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}
