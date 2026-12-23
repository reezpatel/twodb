import { IconButton, cn } from "@twodb/blocks";
import { StoredImage } from "../../ui/StoredImage";
import { Camera, Loader2, Star, X } from "lucide-react";

/** Shared photo editor. `tiles` preserves the item editor's compact fixed-size tiles. */
export function PhotoStrip({
  imageIds,
  uploading,
  onAdd,
  onRemove,
  onCover,
  layout = "grid",
  multiple = true,
  showCoverAction = multiple,
}: {
  imageIds: string[];
  uploading: number;
  onAdd: (files: FileList) => void;
  onRemove: (id: string) => void;
  onCover?: (id: string) => void;
  layout?: "grid" | "tiles";
  multiple?: boolean;
  /** Whether the non-cover images offer a make-cover action. */
  showCoverAction?: boolean;
}) {
  const tiles = layout === "tiles";
  return (
    <div className={tiles ? "flex flex-wrap gap-3" : "grid grid-cols-3 gap-2"}>
      {imageIds.map((id, i) => (
        <div key={id} className={cn("group relative overflow-hidden rounded-md border border-outline bg-stone", tiles ? "size-32" : "aspect-square")}>
          <StoredImage id={id} alt="" className="size-full object-cover" />
          {i === 0 && multiple ? (
            <span
              className={cn(
                "absolute rounded-sm bg-ink/80 px-1.5 text-[10px] font-medium text-paper",
                tiles ? "bottom-1.5 left-1.5 py-0.5" : "bottom-1 left-1",
              )}
            >
              Cover
            </span>
          ) : null}
          {showCoverAction && i !== 0 ? (
            <IconButton
              label="Make cover"
              variant="scrim"
              size="sm"
              onClick={() => onCover?.(id)}
              className={cn("absolute opacity-0 transition group-hover:opacity-100", tiles ? "bottom-1.5 left-1.5" : "bottom-1 left-1")}
            >
              <Star className="size-3" />
            </IconButton>
          ) : null}
          <IconButton
            label="Remove photo"
            variant="scrim"
            size="sm"
            onClick={() => onRemove(id)}
            className={cn("absolute hover:opacity-100", tiles ? "top-1.5 right-1.5" : "top-1 right-1 opacity-80")}
          >
            <X className="size-3" />
          </IconButton>
        </div>
      ))}
      {Array.from({ length: uploading }).map((_, i) => (
        <div key={`u${i}`} className={cn("grid place-items-center rounded-md border border-dashed border-outline", tiles ? "size-32" : "aspect-square")}>
          <Loader2 className="size-5 animate-spin text-ink-muted" />
        </div>
      ))}
      <label
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed text-ink-muted transition hover:bg-stone hover:text-ink",
          tiles
            ? "size-32 gap-1.5 border-ink/25 text-[12px] hover:border-ink/50"
            : "aspect-square gap-1 border-outline text-xs font-medium hover:border-ink/30",
        )}
      >
        <Camera className="size-5" strokeWidth={1.5} />
        <span>{uploading > 0 && !multiple ? "Uploading…" : "Add photo"}</span>
        <input
          type="file"
          accept="image/*"
          capture={tiles ? undefined : "environment"}
          multiple={multiple}
          className="hidden"
          onChange={(e) => e.target.files && onAdd(e.target.files)}
        />
      </label>
    </div>
  );
}
