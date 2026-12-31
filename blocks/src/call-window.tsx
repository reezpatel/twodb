import * as React from "react";
import { Maximize2, Minimize2, SignalHigh, SignalLow, SignalMedium } from "lucide-react";
import { cva } from "class-variance-authority";
import { IconButton } from "./icon-button";
import { cn } from "./utils";

const buttonVariants = cva("flex shrink-0 items-center justify-center rounded-full outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-45", {
  variants: {
    tone: { off: "bg-white typ-inverse hover:bg-white/85", on: "bg-white/20 typ-inverse hover:bg-white/30", end: "bg-red-700 typ-inverse hover:bg-red-800", answer: "bg-green-700 typ-inverse hover:bg-green-800" },
    size: { md: "size-10 [&_svg]:size-5", lg: "size-14 [&_svg]:size-6" },
  },
  defaultVariants: { tone: "on", size: "lg" },
});
export interface CallButtonProps extends Omit<React.ComponentProps<"button">, "title"> {
  label: string;
  /** `off` for something that is switched off, such as the microphone. */
  tone?: "on" | "off" | "end" | "answer";
  size?: "md" | "lg";
}
export function CallButton({ label, tone, size, className, ...props }: CallButtonProps) {
  return <button type="button" aria-label={label} title={label} data-slot="call-button" className={cn(buttonVariants({ tone, size }), className)} {...props} />;
}

/** A picture that moves. `attach` gets the element, and gives a function that takes it away again. */
export function CallPicture({ label, attach, mirrored, fit = "cover" }: { label: string; attach: (video: HTMLVideoElement) => () => void; mirrored?: boolean; fit?: "cover" | "contain" }) {
  const video = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => attach(video.current!), [attach]);
  return <video ref={video} aria-label={label} autoPlay playsInline muted className={cn("size-full", fit === "cover" ? "object-cover" : "object-contain", mirrored && "-scale-x-100")} />;
}

export interface CallWindowProps {
  label: string;
  title: string;
  /** Such as `Ringing…` or how long it goes on. */
  status: string;
  quality?: "good" | "fair" | "poor";
  /** Said above the picture, such as that the network is slow. */
  notice?: React.ReactNode;
  /** Instead of their picture. */
  avatar: React.ReactNode;
  picture?: React.ReactNode;
  ownPicture?: React.ReactNode;
  controls: React.ReactNode;
  /** A small window beside the rest of the page. */
  small: boolean;
  onSmall: (small: boolean) => void;
}

const QUALITY = { good: ["The connection is good", SignalHigh], fair: ["The connection is not very good", SignalMedium], poor: ["The connection is bad", SignalLow] } as const;

/** Of a call between two people: over everything, or as a small window that can be moved. */
export function CallWindow({ label, title, status, quality, notice, avatar, picture, ownPicture, controls, small, onSmall }: CallWindowProps) {
  const box = React.useRef<HTMLElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number }>();
  const from = React.useRef<{ x: number; y: number } | null>(null);
  const [swapped, setSwapped] = React.useState(false);
  const Quality = quality ? QUALITY[quality][1] : undefined;
  // The keyboard goes to the call, and not to what it covers.
  React.useEffect(() => {
    if (!small) box.current?.focus();
  }, [small]);
  const [large, corner] = swapped && picture && ownPicture ? [ownPicture, picture] : [picture, ownPicture];
  return (
    <section
      ref={box}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-slot="call-window"
      data-size={small ? "small" : "large"}
      style={small && at ? { left: at.x, top: at.y, right: "auto", bottom: "auto" } : undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !small) {
          e.stopPropagation();
          onSmall(true);
        }
      }}
      className={cn("typ-inverse fixed z-[60] flex flex-col overflow-hidden bg-neutral-950 outline-none", small ? "right-3 bottom-20 h-52 w-72 max-w-[calc(100vw-1.5rem)] rounded-[14px] shadow-2xl ring-1 ring-white/20" : "inset-0")}
    >
      <div className={cn("absolute inset-0 flex items-center justify-center", !large && "[&_[data-slot=avatar]]:opacity-90")}>{large ?? <span className={small ? "-mt-10" : "-mt-16"}>{avatar}</span>}</div>
      <header
        onPointerDown={(e) => {
          if (!small || (e.target as HTMLElement).closest("button")) return;
          const r = box.current!.getBoundingClientRect();
          from.current = { x: e.clientX - r.left, y: e.clientY - r.top };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!from.current) return;
          const r = box.current!.getBoundingClientRect();
          setAt({ x: Math.min(innerWidth - r.width - 4, Math.max(4, e.clientX - from.current.x)), y: Math.min(innerHeight - r.height - 4, Math.max(4, e.clientY - from.current.y)) });
        }}
        onPointerUp={() => (from.current = null)}
        className={cn("relative flex items-center gap-2 bg-gradient-to-b from-black/80 to-black/40", small ? "cursor-move touch-none px-2.5 py-1.5" : "px-4 py-3")}
      >
        <div className="min-w-0 flex-1">
          <h2 className={cn("typ-body-bold truncate ", small ? "typ-body  leading-4" : "typ-base ")}>{title}</h2>
          <p role="timer" className={cn("truncate typ-inverse", small ? "typ-hint-inverse leading-4 tabular-nums" : "typ-body tabular-nums")}>{status}</p>
        </div>
        {Quality ? (
          <span role="img" aria-label={QUALITY[quality!][0]} title={QUALITY[quality!][0]} className={cn("[&_svg]:size-5", quality === "poor" && "text-red-300")}>
            <Quality />
          </span>
        ) : null}
        <IconButton label={small ? "Large window" : "Small window"} variant="overlay" size="lg" onClick={() => onSmall(!small)}>
          {small ? <Maximize2 /> : <Minimize2 />}
        </IconButton>
      </header>
      {notice ? <div role="status" className={cn("relative self-center rounded-full bg-black/75 px-3 py-1 text-center", small ? "typ-caption mx-2 " : "typ-body mt-2 ")}>{notice}</div> : null}
      <span role="presentation" className="flex-1" />
      {corner && !small ? (
        <button type="button" aria-label="Swap the two pictures" onClick={() => setSwapped(!swapped)} className="relative mr-4 mb-3 h-40 w-28 self-end overflow-hidden rounded-[10px] bg-black shadow-lg ring-1 ring-white/30 outline-none focus-visible:ring-2 focus-visible:ring-white sm:h-36 sm:w-52">
          {corner}
        </button>
      ) : null}
      <footer className={cn("relative flex flex-wrap items-center justify-center bg-gradient-to-t from-black/80 to-black/30", small ? "gap-2 px-2 py-2" : "gap-3 px-3 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]")}>{controls}</footer>
    </section>
  );
}

/** Somebody is calling. It covers only a corner, so the page can still be used. */
export function RingingCard({ title, about, avatar, children }: { title: string; about: string; avatar: React.ReactNode; children: React.ReactNode }) {
  return (
    <section role="alertdialog" aria-label={`${title}: ${about}`} data-slot="ringing-card" className="typ-inverse fixed inset-x-3 top-3 z-[70] flex animate-in items-center gap-3 rounded-[14px] bg-neutral-950 p-3 shadow-2xl ring-1 ring-white/20 fade-in-0 slide-in-from-top-4 sm:left-auto sm:w-96">
      <span role="presentation" className="motion-safe:animate-pulse">{avatar}</span>
      <div className="min-w-0 flex-1">
        <h2 className="typ-body-bold truncate ">{title}</h2>
        <p className="typ-hint-inverse truncate ">{about}</p>
      </div>
      {children}
    </section>
  );
}
/** How loud the microphone is, from 0 to 1. */
export function LoudnessBar({ value }: { value: number }) {
  return (
    <div role="meter" aria-label="Loudness of the microphone" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} className="h-1.5 w-full overflow-hidden rounded-full bg-ink/15">
      <div className="h-full rounded-full bg-success transition-[width] duration-100" style={{ width: `${Math.min(100, value * 100)}%` }} />
    </div>
  );
}
