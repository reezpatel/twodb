import { Plus } from "lucide-react";
import { Button } from "@twodb/blocks";
import type { Row } from "../../../shared/model.js";
import type { DatabaseViewModel } from "../hooks/useDatabaseView.js";
import { RowCard } from "../partials/RowCard.js";
import { isImageCover } from "../../doc/partials/PageCover.js";
import { AssetImage } from "../../lib/assets.js";
import { useAssetUrlFetcher } from "../../lib/keypad-context.js";

const COLS = { small: "minmax(180px,1fr)", medium: "minmax(240px,1fr)", large: "minmax(320px,1fr)" };
const COVER_H = { small: 100, medium: 140, large: 190 };

function Cover({ row, height }: { row: Row; height: number }) {
  const fetcher = useAssetUrlFetcher();
  if (row.cover)
    return isImageCover(row.cover) ? (
      <AssetImage src={row.cover} fetcher={fetcher} alt="" className="w-full border-b border-outline object-cover" style={{ height }} />
    ) : (
      <div className="w-full border-b border-outline" style={{ height, background: row.cover }} />
    );
  return (
    <div className="overflow-hidden border-b border-outline bg-ink/[0.025] px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-muted" style={{ height }}>
      {row.preview || <span className="opacity-60">Empty page</span>}
    </div>
  );
}

export function GalleryView({ m }: { m: DatabaseViewModel }) {
  const size = m.view?.config.gallery?.size ?? "medium";
  const showCover = (m.view?.config.gallery?.cover ?? "page") !== "none";
  return (
    <div className="grid gap-3 pb-3" style={{ gridTemplateColumns: `repeat(auto-fill, ${COLS[size]})` }}>
      {m.rows.map((r) => (
        <RowCard
          key={r.id}
          row={r}
          fields={m.visible}
          relations={m.relations}
          onOpen={() => m.openRow(r.id)}
          cover={showCover ? <Cover row={r} height={COVER_H[size]} /> : undefined}
        />
      ))}
      <Button
        type="button"
        variant="dashed"
        size="xs"
        onClick={() => void m.addRow({}, { open: true })}
        className="h-auto min-h-[90px] gap-1.5 rounded-[9px] text-[13px] hover:bg-ink/[0.03]"
      >
        <Plus size={15} /> New page
      </Button>
    </div>
  );
}
