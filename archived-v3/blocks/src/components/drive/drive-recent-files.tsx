import { relativeTime } from "../../lib/format";
import { FileGlyph } from "./file-glyph";
import type { DriveEntry } from "./drive-types";

/** Compact "Recent files" tiles. */
function DriveRecentFiles({ entries }: { entries: DriveEntry[] }) {
  return (
    <section data-slot="drive-recent-files" className="mb-6">
      <h3 className="mb-2 font-sans text-sm font-medium text-ink-muted">Recent files</h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
        {entries.map((e) => (
          <div key={e.id} className="flex items-center gap-2 rounded-lg border border-outline bg-card p-2.5">
            <FileGlyph entry={e} size="sm" />
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-ink">{e.name}</div>
              <div className="text-[11px] text-ink-muted">{relativeTime(e.updatedAt)}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export { DriveRecentFiles };
