import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../../../lib/utils";
import { IconButton } from "../icon-button/icon-button";
import { FileTile } from "../file-tile/file-tile";

/**
 * One slide. Images (incl. animated GIF) render as <img>; videos as <video>; any other file as a
 * file tile (type badge + name) that opens/downloads the file in the `lg` size.
 */
export interface MediaCarouselItem {
  id: string;
  kind: "image" | "video" | "file";
  src: string;
  alt?: string;
  /** File slides: the sender's name for the file (what the tile shows) and its size in bytes. */
  fileName?: string;
  size?: number;
  /** MIME type when supplied by the attachment API; enables PDF preview. */
  contentType?: string;
}

const carouselVariants = cva("relative w-full overflow-hidden bg-stone select-none", {
  variants: {
    size: {
      /** Board card: fixed height, tap-through to the parent (no controls), dots only. */
      sm: "h-full",
      /** Detail view: tall, with prev/next controls and inline video controls. */
      lg: "max-h-[60vh]",
    },
    aspect: {
      /** Fill the parent box (cards already size themselves). */
      auto: "",
      square: "aspect-square",
      portrait: "aspect-[3/4]",
      landscape: "aspect-[4/3]",
    },
  },
  defaultVariants: { size: "sm", aspect: "auto" },
});

export interface MediaCarouselProps extends VariantProps<typeof carouselVariants> {
  items: MediaCarouselItem[];
  /** Aria label for the group (e.g. the pin title). */
  label?: string;
  className?: string;
  /** Stop pointer events from reaching the parent (cards open the pin on click). */
  stopClickPropagation?: boolean;
}

/**
 * Horizontal snap carousel for a pin's media, with prev/next, dot indicators and an "n / total" badge.
 * `size="sm"` is for board cards (dots + badge, swipes, no video controls); `size="lg"` for the detail
 * view (controls, inline video playback). A single item renders without any chrome.
 */
export function MediaCarousel({ items, size, aspect, label, className, stopClickPropagation = false }: MediaCarouselProps) {
  const trackRef = React.useRef<HTMLDivElement>(null);
  const [index, setIndex] = React.useState(0);
  const count = items.length;

  // Keep `index` in range when items change (a pin refresh swaps the signed URLs).
  React.useEffect(() => {
    if (index > Math.max(0, count - 1)) setIndex(Math.max(0, count - 1));
  }, [count, index]);

  const scrollTo = React.useCallback(
    (next: number) => {
      const track = trackRef.current;
      const target = Math.min(Math.max(0, next), count - 1);
      if (!track) return setIndex(target);
      const slide = track.children.item(target) as HTMLElement | null;
      slide?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
      setIndex(target);
    },
    [count],
  );

  // Track the visible slide as the user swipes (scroll-snap settles on slide boundaries).
  const onScroll = React.useCallback(() => {
    const track = trackRef.current;
    if (!track || count < 2) return;
    const slide = track.children.item(0) as HTMLElement | null;
    const width = slide ? slide.offsetWidth + (parseFloat(getComputedStyle(track).columnGap || "0") || 0) : track.clientWidth;
    if (width > 0) setIndex(Math.min(count - 1, Math.round(track.scrollLeft / width)));
  }, [count]);

  if (count === 0) return null;
  const single = count < 2;

  return (
    <div
      role="group"
      aria-roledescription="carousel"
      aria-label={label ?? "Media"}
      data-slot="media-carousel"
      data-size={size ?? "sm"}
      // Focusable only when there is something to navigate; the ring uses the design tokens.
      tabIndex={single ? undefined : 0}
      className={cn(
        carouselVariants({ size, aspect }),
        !single && "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ion-deep",
        className,
      )}
      onKeyDown={(e) => {
        if (single) return;
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          scrollTo(index - 1);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          scrollTo(index + 1);
        }
      }}
      onClick={stopClickPropagation ? (e) => e.stopPropagation() : undefined}
    >
      <div
        ref={trackRef}
        className="flex h-full w-full snap-x snap-mandatory scroll-smooth overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={onScroll}
      >
        {items.map((item, i) => (
          <div
            key={item.id}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${count}`}
            className="h-full w-full shrink-0 snap-start snap-always"
          >
            {item.kind === "video" ? (
              <video
                src={item.src}
                controls={size === "lg"}
                muted={size !== "lg"}
                playsInline
                preload="metadata"
                className={cn("h-full w-full", size === "lg" ? "object-contain" : "object-cover")}
              />
            ) : item.kind === "file" ? (
              <FileTile size={size === "lg" ? "lg" : "sm"} file={{ ext: "", name: item.fileName ?? item.alt ?? "file", size: item.size, src: item.src }} />
            ) : (
              <img
                src={item.src}
                alt={item.alt ?? ""}
                loading="lazy"
                draggable={false}
                className={cn("h-full w-full", size === "lg" ? "object-contain" : "object-cover")}
              />
            )}
          </div>
        ))}
      </div>

      {single ? null : (
        <>
          {size === "lg" ? (
            <>
              <IconButton
                variant="overlay"
                size="lg"
                label="Previous"
                aria-disabled={index === 0}
                disabled={index === 0}
                onClick={() => scrollTo(index - 1)}
                className="absolute left-2 top-1/2 -translate-y-1/2"
              >
                <ChevronLeft />
              </IconButton>
              <IconButton
                variant="overlay"
                size="lg"
                label="Next"
                aria-disabled={index === count - 1}
                disabled={index === count - 1}
                onClick={() => scrollTo(index + 1)}
                className="absolute right-2 top-1/2 -translate-y-1/2"
              >
                <ChevronRight />
              </IconButton>
            </>
          ) : null}
          <span
            className="pointer-events-none absolute right-2 top-2 rounded-[6px] bg-black/45 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur"
            data-slot="media-carousel-counter"
          >
            {index + 1} / {count}
          </span>
          <div className="pointer-events-none absolute inset-x-0 bottom-1.5 flex justify-center gap-1" data-slot="media-carousel-dots">
            {items.map((item, i) => (
              <span key={item.id} aria-hidden className={cn("size-1.5 rounded-full transition-colors", i === index ? "bg-white" : "bg-white/40")} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export { carouselVariants };
