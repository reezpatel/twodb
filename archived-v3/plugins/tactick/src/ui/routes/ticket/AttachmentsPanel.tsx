import { useEffect, useRef, useState } from "react";
import { FileText, Paperclip, X } from "lucide-react";
import { Button, IconButton, Input } from "@twodb/blocks";
import { Section } from "./Section";
import { bytes, timeAgo } from "../../lib/format";
import type { TicketDetail } from "../../lib/types";
import type { TicketPageApi } from "./useTicketPage";

/** Resolves a stored attachment's bytes (base64 → data URL) on mount. */
function useAttachmentUrl(url: (id: string) => Promise<string>, id: string) {
  const [resolved, setResolved] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void url(id).then((u) => active && setResolved(u));
    return () => {
      active = false;
    };
  }, [url, id]);
  return resolved;
}

export function AttachmentsPanel({ t, api }: { t: TicketDetail; api: TicketPageApi }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const up = (files: FileList | File[] | null) => {
    const f = files ? Array.from(files) : [];
    if (f.length) api.attachments.upload.mutate(f);
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        up(e.dataTransfer.files);
      }}
      className={over ? "rounded-md ring-2 ring-ion-deep" : ""}
    >
      <Section
        title="Attachments"
        count={t.attachments.length}
        action={
          <Button variant="muted" size="xs" onClick={() => input.current?.click()}>
            <Paperclip className="size-3" />
            Attach
          </Button>
        }
      >
        <Input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            up(e.target.files);
            e.target.value = "";
          }}
        />
        {api.attachments.upload.isPending ? <div className="text-xs text-ink-muted">Uploading…</div> : null}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {t.attachments.map((a) => (
            <AttachmentCell key={a.id} a={a} url={api.attachments.url} onRemove={() => api.attachments.remove.mutate(a.id)} />
          ))}
        </div>
      </Section>
    </div>
  );
}

function AttachmentCell({ a, url, onRemove }: { a: TicketDetail["attachments"][number]; url: (id: string) => Promise<string>; onRemove: () => void }) {
  const href = useAttachmentUrl(url, a.id);
  return (
    <div className="group relative overflow-hidden rounded-md border border-outline bg-card">
      <a href={href ?? "#"} target="_blank" rel="noreferrer noopener" className="block">
        {a.contentType.startsWith("image/") ? (
          <img src={href ?? undefined} alt={a.fileName} loading="lazy" className="h-24 w-full object-cover" />
        ) : (
          <div className="flex h-24 items-center justify-center bg-stone">
            <FileText className="size-7 text-ink-muted" />
          </div>
        )}
        <div className="truncate px-2 pt-1.5 text-xs font-medium">{a.fileName}</div>
        <div className="px-2 pb-1.5 text-[11px] text-ink-muted">
          {bytes(a.size)} · {timeAgo(a.createdAt)}
        </div>
      </a>
      <span className="absolute top-1 right-1 hidden group-hover:block">
        <IconButton label={`Delete ${a.fileName}`} variant="danger" size="sm" onClick={onRemove}>
          <X />
        </IconButton>
      </span>
    </div>
  );
}
