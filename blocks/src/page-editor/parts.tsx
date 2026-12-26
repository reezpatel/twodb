import * as React from "react";
import { FileText, Trash2 } from "lucide-react";
import { Button } from "../button";
import { IconButton } from "../icon-button";
import { cn } from "../utils";
import { cleanText, isLine, plainText, type Heading, type PageBlock } from "./content";

/** The emoji of a page, or a sheet if it has none. */
export const PageIcon = ({ icon }: { icon?: string }) => (icon ? <span aria-hidden className="w-4 text-center text-[15px] leading-none">{icon}</span> : <FileText aria-hidden />);

/** The headings of a page. */
export function TableOfContents({ headings, active, onOpen }: { headings: Heading[]; /** Which one is being read. */ active?: string; onOpen: (id: string) => void }) {
  if (!headings.length) return null;
  const least = Math.min(...headings.map((h) => h.level));
  return (
    <nav aria-label="On this page" data-slot="table-of-contents" className="font-sans text-[13px]">
      <h2 className="px-2 pb-1.5 text-[11px] font-medium tracking-wider text-ink-muted uppercase">On this page</h2>
      <ul className="flex flex-col gap-px">
        {headings.map((h) => (
          <li key={h.id}>
            <button type="button" aria-current={h.id === active || undefined} onClick={() => onOpen(h.id)} style={{ paddingLeft: `${0.5 + (h.level - least) * 0.875}rem` }} className="w-full rounded-sm py-1 pr-2 text-left leading-4 text-ink-muted outline-none hover:bg-stone hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep aria-[current]:font-medium aria-[current]:text-ink pointer-coarse:py-2.5">
              <span className="line-clamp-2">{h.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Below a block that somebody else has changed or deleted while it was written here. */
export function OtherVersion({ by, theirs, titleOf, onKeep }: { by?: string; /** Without it, they deleted the block. */ theirs?: PageBlock; titleOf: (page: string) => string | undefined; onKeep: (which: "mine" | "theirs" | "both") => void }) {
  return (
    <div role="group" aria-label="Two versions" data-slot="other-version" data-keeps="" className="my-1.5 rounded-md border border-warning/60 bg-warning/10 p-3 font-sans text-sm leading-5 whitespace-normal text-ink">
      <p className="font-medium">{theirs ? `${by ?? "Somebody else"} has changed this too:` : `${by ?? "Somebody else"} has deleted this. Keep your text?`}</p>
      {theirs ? <div className="mt-2 border-l-2 border-warning/60 pl-3 [overflow-wrap:anywhere] whitespace-pre-wrap">{<BlockText block={theirs} titleOf={titleOf} />}</div> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="compact" onClick={() => onKeep("mine")}>
          {theirs ? "Keep mine" : "Keep it"}
        </Button>
        <Button size="compact" variant="secondary" onClick={() => onKeep("theirs")}>
          {theirs ? "Keep theirs" : "Delete it"}
        </Button>
        {theirs ? (
          <Button size="compact" variant="secondary" onClick={() => onKeep("both")}>
            Keep both
          </Button>
        ) : null}
      </div>
    </div>
  );
}
/** The text of a block, only to read. */
export function BlockText({ block, titleOf }: { block: PageBlock; titleOf: (page: string) => string | undefined }) {
  if (!isLine(block.kind)) return block.kind === "code" ? <code className="font-mono text-[13px]">{plainText(block)}</code> : <>{plainText(block, (p) => titleOf(p) ?? "") || block.kind}</>;
  const pieces = cleanText(block.content["text"]);
  if (!pieces.length) return <span className="text-ink-muted">Empty</span>;
  return pieces.map((p, i) => {
    if ("break" in p) return <br key={i} />;
    if ("page" in p) return <span key={i} className="font-medium text-ion-deep">{titleOf(p.page) || "Untitled"}</span>;
    const m = p.marks ?? [];
    return (
      <span key={i} className={cn(m.includes("bold") && "font-semibold", m.includes("italic") && "italic", m.includes("strike") && "line-through", (m.includes("underline") || p.link) && "underline", m.includes("code") && "font-mono text-[13px]")}>
        {p.text}
      </span>
    );
  });
}
/** Below a block that could not be saved. */
export function BlockProblem({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" data-keeps="" className="my-1 rounded-md bg-destructive/10 px-3 py-1.5 font-sans text-[13px] leading-5 whitespace-normal text-destructive">
      Not saved: {children}
    </p>
  );
}

export interface PagePictureProps {
  name: string;
  /** Its address in this window, once it is there. */
  picture?: string;
  /** In percent of the page. */
  width?: number;
  /** From 0 to 1 while it is sent. */
  progress?: number;
  error?: string;
  onWidth?: (width: number) => void;
  onOpen?: () => void;
  onRetry?: () => void;
  onRemove?: () => void;
  /** Called once when it comes near the part of the page that is seen. */
  onSeen?: () => void;
}
/** A picture in a page. Its right edge makes it larger and smaller, also with the arrow keys. */
export function PagePicture({ name, picture, width = 100, progress, error, onWidth, onOpen, onRetry, onRemove, onSeen }: PagePictureProps) {
  const seen = React.useRef(onSeen);
  seen.current = onSeen;
  React.useEffect(() => {
    const look = new IntersectionObserver(
      (all) => {
        if (!all.some((e) => e.isIntersecting)) return;
        look.disconnect();
        seen.current?.();
      },
      { rootMargin: "600px" },
    );
    look.observe(box.current!);
    return () => look.disconnect();
  }, []);
  const box = React.useRef<HTMLDivElement>(null);
  const [now, setNow] = React.useState<number>();
  const shown = now ?? width;
  const clamp = (w: number) => Math.round(Math.max(10, Math.min(100, w)));
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    const edge = e.currentTarget;
    edge.setPointerCapture(e.pointerId);
    const [x, whole] = [e.clientX, box.current!.parentElement!.clientWidth];
    let last = width;
    const move = (m: PointerEvent) => setNow((last = clamp(width + ((m.clientX - x) / whole) * 100)));
    const up = () => {
      edge.removeEventListener("pointermove", move);
      setNow(undefined);
      if (last !== width) onWidth?.(last);
    };
    edge.addEventListener("pointermove", move);
    edge.addEventListener("pointerup", up, { once: true });
    edge.addEventListener("pointercancel", () => (edge.removeEventListener("pointermove", move), setNow(undefined)), { once: true });
  };
  const sending = progress !== undefined && progress < 1 && !error;
  return (
    <div ref={box} data-slot="page-picture" className="group/picture relative my-1 max-w-full" style={{ width: `${shown}%` }}>
      {picture ? (
        <button type="button" tabIndex={-1} aria-label={`Open ${name}`} onDoubleClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen?.()} className="block w-full rounded-md outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
          <img src={picture} alt={name} draggable={false} className={cn("block w-full rounded-md", sending && "opacity-60")} />
        </button>
      ) : (
        <div className="flex h-32 items-center justify-center rounded-md bg-ink/[0.06] px-3 text-center font-sans text-[13px] text-ink-muted">{error ? name : "Loading the picture…"}</div>
      )}
      {sending ? (
        <div role="progressbar" aria-label={`Sending ${name}`} aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-ink/20">
          <div className="h-full bg-ion-deep transition-[width]" style={{ width: `${progress * 100}%` }} />
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="mt-1 flex flex-wrap items-center gap-2 font-sans text-[13px] text-destructive">
          {error}
          {onRetry ? <Button size="xs" variant="secondary" onClick={onRetry}>Try again</Button> : null}
          {onRemove ? <IconButton label={`Remove ${name}`} size="sm" onClick={onRemove}><Trash2 /></IconButton> : null}
        </div>
      ) : null}
      {onWidth && picture ? (
        <div
          role="slider"
          tabIndex={0}
          aria-label={`Width of ${name}`}
          aria-valuemin={10}
          aria-valuemax={100}
          aria-valuenow={shown}
          aria-valuetext={`${shown} percent`}
          onPointerDown={down}
          onKeyDown={(e) => {
            const by = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
            if (!by) return;
            e.preventDefault();
            onWidth(clamp(width + by));
          }}
          className="absolute inset-y-0 -right-1 flex w-4 cursor-ew-resize touch-none items-center justify-center rounded-sm opacity-0 outline-none group-hover/picture:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ion-deep pointer-coarse:opacity-100"
        >
          <span className="h-10 w-1.5 rounded-full border border-paper bg-ink/70" />
        </div>
      ) : null}
    </div>
  );
}

/** A page that takes a whole line. */
export function PageCard({ title, icon, href, gone, onOpen }: { title: string; icon?: string; href: string; gone?: boolean; onOpen: (newTab: boolean) => void }) {
  const look = "my-0.5 inline-flex max-w-full items-center gap-2 rounded-sm px-1.5 py-1 font-sans text-[15px] leading-5 [&_svg]:size-4 [&_svg]:shrink-0";
  const inner = (
    <>
      {icon && !gone ? <span aria-hidden className="text-base leading-none">{icon}</span> : <FileText aria-hidden className="text-ink-muted" />}
      <span className="truncate">{gone ? "Page that is gone" : title || "Untitled"}</span>
    </>
  );
  if (gone) return <span className={cn(look, "text-ink-muted")}>{inner}</span>;
  return (
    <a
      href={href}
      data-keeps=""
      className={cn(look, "font-medium text-ink! no-underline! outline-none hover:bg-ink/[0.06] focus-visible:outline-2 focus-visible:outline-ion-deep")}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpen(e.ctrlKey || e.metaKey || e.shiftKey);
      }}
    >
      {inner}
    </a>
  );
}
