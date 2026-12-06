import { useEffect, useState } from "react";
import { FileAudio, FileText, FileVideo, Paperclip, X } from "lucide-react";
import { rpc } from "../../../lib/decode-client.js";
import { MessageQueue } from "@twodb/blocks";
import { cn } from "../../../lib/cn.js";
import { fuzzyFilter } from "../../../lib/fuzzy.js";

/** Attached-file chips above the composer (legacy code-chat-attachments).
 *  `items` are { path, uploaded?, name? }; uploaded files show their basename. */
export function AttachmentChips(props: { items: Array<{ path: string; uploaded?: boolean; name?: string }>; onRemove: (path: string) => void }) {
  if (props.items.length === 0) return null;
  return (
    <div data-slot="attachment-chips" className="flex flex-wrap gap-1 px-1">
      {props.items.map((item) => (
        <span
          key={item.path}
          className="flex max-w-56 items-center gap-1 rounded-md border border-outline bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-muted"
          title={item.path}
        >
          <Paperclip className="size-3 shrink-0" />
          <span className="truncate">{item.uploaded ? (item.name ?? item.path.split("/").pop()) : item.path}</span>
          <button
            type="button"
            aria-label={`Remove attachment ${item.path}`}
            className="shrink-0 text-ink-muted hover:text-destructive"
            onClick={() => props.onRemove(item.path)}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
    </div>
  );
}

/** `@` mention popup: filtered directory files, keyboard navigable. */
export function MentionPopup(props: {
  query: string;
  files: string[];
  activeIndex: number;
  onPick: (index: number) => void;
  onHover: (index: number) => void;
}) {
  const matches = fuzzyFilter(props.files, props.query, (f) => f, 8);
  if (matches.length === 0) return null;
  return (
    <div
      data-slot="mention-popup"
      role="listbox"
      className="absolute bottom-full left-0 z-40 mb-1 max-h-56 w-80 overflow-y-auto rounded-md border border-outline bg-surface shadow-lg"
    >
      {matches.map((f, i) => (
        <button
          key={f}
          type="button"
          role="option"
          aria-selected={i === props.activeIndex}
          className={cn(
            "block w-full truncate px-2.5 py-1 text-left font-mono text-[12px]",
            i === props.activeIndex ? "bg-surface-muted text-ink" : "text-ink-muted",
          )}
          onMouseEnter={() => props.onHover(i)}
          onClick={() => props.onPick(i)}
        >
          {f}
        </button>
      ))}
    </div>
  );
}

/** Queued (steering) messages above the composer, using the shared blocks
 * MessageQueue. The queue lives on the server, so every viewer sees the same
 * items and a reload loses nothing. "Steer" sends the whole queue now (stops
 * the current run); reordering isn't supported server-side. */
export function QueuePills(props: { items: Array<{ id: string; content: string }>; onRemove: (id: string) => void; onSendNow: () => void }) {
  if (props.items.length === 0) return null;
  return <MessageQueue items={props.items} onRemove={props.onRemove} onSendNow={() => props.onSendNow()} />;
}

export interface SentAttachment {
  key: string;
  name: string;
  mediaType: string;
  size?: number;
}

const fmtSize = (n?: number) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

async function fetchBlobUrl(sessionId: string, key: string): Promise<string> {
  // The backend answers with a presigned `url` (preferred) or inline base64 `data` + `mediaType`.
  const r = await rpc<{ url?: string; data?: string; dataBase64?: string; mediaType?: string }>("sessions.attachment.get", { id: sessionId, key });
  if (r.url) return r.url;
  const b64 = r.dataBase64 ?? r.data;
  if (!b64) throw new Error("attachment unavailable");
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: r.mediaType ?? "application/octet-stream" }));
}

/** Files that went to the model with a user message: image thumbnail or an icon chip with name + size. Click opens the
 *  file; hovering shows the S3 key. */
export function MessageAttachments(props: { sessionId: string; items: SentAttachment[] }) {
  if (props.items.length === 0) return null;
  return (
    <div data-slot="message-attachments" className="mt-1 flex flex-wrap justify-end gap-1.5 px-1">
      {props.items.map((a) => (
        <AttachmentChip key={a.key} sessionId={props.sessionId} a={a} />
      ))}
    </div>
  );
}

function AttachmentChip({ sessionId, a }: { sessionId: string; a: SentAttachment }) {
  const isImage = a.mediaType.startsWith("image/");
  const [thumb, setThumb] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!isImage) return;
    let url: string | null = null;
    let live = true;
    fetchBlobUrl(sessionId, a.key)
      .then((u) => {
        url = u;
        if (live) setThumb(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [sessionId, a.key, isImage]);

  const open = async () => {
    try {
      const url = thumb ?? (await fetchBlobUrl(sessionId, a.key));
      window.open(url, "_blank", "noopener");
    } catch {
      setFailed(true);
    }
  };
  const Icon = a.mediaType.startsWith("audio/") ? FileAudio : a.mediaType.startsWith("video/") ? FileVideo : FileText;
  const title = `${a.name}${a.size != null ? ` · ${fmtSize(a.size)}` : ""}\n${a.key}${failed ? "\n(could not load)" : ""}`;

  if (isImage && thumb) {
    return (
      <button type="button" title={title} onClick={() => void open()} className="overflow-hidden rounded-md border border-outline bg-surface">
        <img src={thumb} alt={a.name} className="max-h-24 max-w-40 object-cover" />
      </button>
    );
  }
  return (
    <button
      type="button"
      title={title}
      onClick={() => void open()}
      className="flex max-w-56 items-center gap-1.5 rounded-md border border-outline bg-surface px-2 py-1 text-left text-[11px] text-ink-muted hover:text-ink"
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{a.name}</span>
      {a.size != null ? <span className="shrink-0 opacity-70">{fmtSize(a.size)}</span> : null}
    </button>
  );
}
