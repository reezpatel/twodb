import { ExternalLink, Globe, Pencil, Trash2 } from "lucide-react";
import { IconButton } from "../ui/icon-button/icon-button";

export interface BookmarkRowData {
  id: string;
  title: string;
  url: string;
  hostLabel: string;
  description?: string | null;
  faviconSrc?: string | null;
}

/** One bookmark: favicon, title, host, hover actions. */
function BookmarkRow({ bookmark, onEdit, onDelete }: { bookmark: BookmarkRowData; onEdit: (id: string) => void; onDelete: (id: string) => void }) {
  return (
    <div
      data-slot="bookmark-row"
      className="group flex items-center gap-3 rounded-lg border border-outline bg-paper px-3 py-2.5 transition-shadow hover:shadow-sm"
    >
      {bookmark.faviconSrc ? (
        <img src={bookmark.faviconSrc} alt="" className="size-5 shrink-0 rounded-sm" loading="lazy" />
      ) : (
        <Globe aria-hidden className="size-5 shrink-0 text-ink-muted" />
      )}
      <div className="min-w-0 flex-1">
        <a href={bookmark.url} target="_blank" rel="noreferrer" className="block truncate text-sm font-medium text-ink hover:text-ion-deep hover:underline">
          {bookmark.title}
        </a>
        <p className="flex items-center gap-1 truncate text-xs text-ink-muted">
          {bookmark.hostLabel}
          <ExternalLink className="size-3 shrink-0" />
        </p>
        {bookmark.description ? <p className="mt-0.5 line-clamp-1 text-xs text-ink-muted">{bookmark.description}</p> : null}
      </div>
      <span className="hidden shrink-0 gap-0.5 group-hover:flex">
        <IconButton label="Edit bookmark" onClick={() => onEdit(bookmark.id)}>
          <Pencil />
        </IconButton>
        <IconButton label="Delete bookmark" variant="danger" onClick={() => onDelete(bookmark.id)}>
          <Trash2 />
        </IconButton>
      </span>
    </div>
  );
}

export { BookmarkRow };
