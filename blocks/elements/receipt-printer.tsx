import * as React from "react";
import { Button } from "../src/button";
import {
  dampReceiptPull,
  receiptBars,
  receiptDuration,
  receiptEdgeMask,
  receiptNumberFormatter,
  receiptOrder,
  receiptTexture,
  receiptTotals,
  shouldTearReceipt,
  type ReceiptItem,
} from "../src/receipt";
import { cn } from "../src/utils";

export type { ReceiptItem } from "../src/receipt";

export interface ReceiptPrinterProps extends Omit<React.ComponentProps<"div">, "children"> {
  merchant?: string;
  /** Printed order reference. Pass null to generate a stable reference from the receipt content. */
  order?: string | null;
  date?: string;
  items?: ReceiptItem[];
  /** Tax as a fraction of the subtotal, for example 0.08 for 8%. */
  tax?: number;
  currency?: string;
  locale?: string;
  /** Print the first time the printer enters the viewport. */
  autoPrint?: boolean;
  /** Prefix for a generated order reference. Ignored when order is supplied. */
  orderPrefix?: string;
  /** Target print duration in milliseconds. Set to 0 for an immediate feed. */
  printMs?: number;
  /** Delay in milliseconds before a torn sheet starts to fall. */
  tearMs?: number;
  /** Horizontal spacing of the serrated paper teeth. */
  toothWidth?: number;
  /** Depth of the serrated paper teeth. Set to 0 for straight edges. */
  toothDepth?: number;
  /** Thermal scan-line strength from 0 to 1. Set to 0 for clean paper. */
  grain?: number;
  showBarcode?: boolean;
  merchantNote?: string;
  onPrint?: () => void;
  onTear?: () => void;
}

export type ReceiptPhase = "idle" | "printing" | "hanging" | "held" | "falling";
export const DEFAULT_RECEIPT_ITEMS: ReceiptItem[] = [
  { name: "Filter coffee", quantity: 2, price: 180 },
  { name: "Butter croissant", quantity: 1, price: 240 },
  { name: "Oat milk", quantity: 2, price: 60 },
  { name: "Banana bread", quantity: 1, price: 220 },
];

const SLOT = 64;
const GRAVITY = 1600;
interface PaperState {
  phase: ReceiptPhase;
  width: number;
  height: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  hidden: number;
  pause: number;
  elapsed: number;
  duration: number;
  delay: number;
  pointerId: number;
  startX: number;
  startY: number;
  grabX: number;
  grabY: number;
  samples: { time: number; x: number; y: number }[];
  inViewport: boolean;
  visible: boolean;
  autoPrinted: boolean;
  reduced: boolean;
  frame: number;
  last: number;
  carry: number;
}

/**
 * A thermal receipt that feeds from a printer, then tears and falls when pulled.
 * It owns only presentation state; the order, items, totals and callbacks stay with the caller.
 */
export function ReceiptPrinter({
  merchant = "TwoDB Coffee",
  order = "#4182",
  date = "14 Oct 2026 · 08:42",
  items = DEFAULT_RECEIPT_ITEMS,
  tax = 0.08,
  currency = "INR",
  locale = "en-IN",
  autoPrint = true,
  orderPrefix = "RC",
  printMs = 900,
  tearMs = 0,
  toothWidth = 12,
  toothDepth = 4,
  grain = 0.035,
  showBarcode = true,
  merchantNote = "Thank you for your business",
  onPrint,
  onTear,
  className,
  ...props
}: ReceiptPrinterProps) {
  const [phase, setPhase] = React.useState<ReceiptPhase>("idle");
  const [torn, setTorn] = React.useState(false);
  const [paperHeight, setPaperHeight] = React.useState(0);
  const card = React.useRef<HTMLDivElement>(null);
  const paper = React.useRef<HTMLDivElement>(null);
  const printer = React.useRef<HTMLDivElement>(null);
  const printButton = React.useRef<HTMLButtonElement>(null);
  const tearButton = React.useRef<HTMLButtonElement>(null);
  const keyboardFocus = React.useRef(false);
  const callbacks = React.useRef({ onPrint, onTear });
  callbacks.current = { onPrint, onTear };
  const timing = React.useRef({ printMs: receiptDuration(printMs), tearMs: receiptDuration(tearMs) });
  timing.current = { printMs: receiptDuration(printMs), tearMs: receiptDuration(tearMs) };
  const state = React.useRef<PaperState>({
    phase: "idle", width: 0, height: 0, x: 0, y: -400, vx: 0, vy: 0, angle: 0, spin: 0,
    hidden: 0, pause: 0, elapsed: 0, duration: 0, delay: 0, pointerId: -1,
    startX: 0, startY: 0, grabX: 0, grabY: 0, samples: [], inViewport: false,
    visible: false, autoPrinted: false, reduced: false, frame: 0, last: 0, carry: 0,
  });

  // Serialize only receipt content, not formatting or callbacks. Inline item arrays therefore
  // reprint when their values change, not merely because their parent rendered again.
  const contentKey = JSON.stringify([merchant, order, date, items, tax, currency, locale, orderPrefix, merchantNote, showBarcode]);
  const generatedOrder = order || receiptOrder(contentKey, orderPrefix);
  const paperMask = React.useMemo(() => receiptEdgeMask(torn, toothWidth, toothDepth), [torn, toothWidth, toothDepth]);
  const texture = receiptTexture(grain);
  const duration = timing.current.printMs;
  const tornRef = React.useRef(torn);
  tornRef.current = torn;

  const setPhaseBoth = (next: ReceiptPhase) => { state.current.phase = next; setPhase(next); };
  const draw = () => {
    const s = state.current;
    if (!paper.current) return;
    paper.current.style.transform = `translate3d(${s.x.toFixed(2)}px,${s.y.toFixed(2)}px,0) rotate(${s.angle.toFixed(4)}rad)`;
  };
  const measure = () => {
    const s = state.current;
    if (paper.current && card.current) {
      s.width = paper.current.offsetWidth;
      s.height = paper.current.offsetHeight;
      setPaperHeight((current) => current === s.height ? current : s.height);
      s.x = (card.current.clientWidth - s.width) / 2;
    }
  };
  const atSlot = (pull = 0) => {
    const s = state.current;
    s.x = card.current ? (card.current.clientWidth - s.width) / 2 : 0;
    s.y = SLOT + pull;
    s.vx = 0;
    s.vy = 0;
    s.angle = 0;
  };

  const tick = (now: number) => {
    const s = state.current;
    s.frame = 0;
    const dt = s.last ? Math.min((now - s.last) / 1000, 0.04) : 1 / 120;
    s.last = now;
    if (s.phase === "printing") {
      s.elapsed += dt;
      s.pause = s.pause > 0 ? s.pause - dt : 0.025;
      const progress = Math.min(1, s.elapsed / s.duration);
      const target = s.height * (1 - progress);
      s.hidden = Math.max(target, s.hidden + (target - s.hidden) * Math.min(1, 26 * dt));
      if (progress >= 1) s.hidden = 0;
      atSlot(-s.hidden);
      if (printer.current) printer.current.style.transform = `translate3d(${s.pause > 0 ? 0 : Math.sin(now / 9) * 0.4}px,0,0)`;
      if (!s.hidden && progress >= 1) {
        if (printer.current) printer.current.style.transform = "";
        setPhaseBoth("hanging");
      }
    } else if (s.phase === "hanging" && s.pointerId < 0) {
      s.y += (SLOT - s.y) * Math.min(1, dt * 14);
      s.angle += (0 - s.angle) * Math.min(1, dt * 12);
      s.vx = 0;
      s.vy = 0;
    } else if (s.phase === "falling") {
      if (s.delay > 0) { s.delay = Math.max(0, s.delay - dt); draw(); s.frame = requestAnimationFrame(tick); return; }
      s.carry += dt;
      while (s.carry >= 1 / 120) {
        s.carry -= 1 / 120;
        s.vy += GRAVITY / 120;
        s.vx += Math.sin(s.angle) * Math.max(0, s.vy) * 0.002;
        s.x += s.vx / 120;
        s.y += s.vy / 120;
        s.angle += s.spin / 120;
        s.spin *= 0.995;
      }
      if (s.y > (card.current?.clientHeight ?? 480) + s.height) {
        setPhaseBoth("idle");
        s.last = 0;
        draw();
        return;
      }
    }
    draw();
    const moving = s.phase === "printing" || s.phase === "falling" || s.pointerId >= 0 || (s.phase === "hanging" && (Math.abs(s.y - SLOT) > 0.02 || Math.abs(s.angle) > 0.001));
    if (s.visible && moving) s.frame = requestAnimationFrame(tick);
    else s.last = 0;
  };
  function wake() {
    const s = state.current;
    if (s.reduced) {
      if (s.phase === "printing" || s.phase === "hanging") { atSlot(); draw(); setPhaseBoth("hanging"); }
      else if (s.phase === "falling") setPhaseBoth("idle");
      return;
    }
    if (!s.frame && s.visible) s.frame = requestAnimationFrame(tick);
  }
  const releasePointer = () => {
    const s = state.current;
    if (s.pointerId >= 0 && paper.current?.hasPointerCapture(s.pointerId)) paper.current.releasePointerCapture(s.pointerId);
    s.pointerId = -1;
    s.samples = [];
  };
  const print = React.useCallback(() => {
    const s = state.current;
    cancelAnimationFrame(s.frame);
    s.frame = 0;
    s.last = 0;
    releasePointer();
    measure();
    setTorn(false);
    callbacks.current.onPrint?.();
    if (s.reduced || timing.current.printMs === 0) { atSlot(); draw(); setPhaseBoth("hanging"); return; }
    s.hidden = s.height;
    s.pause = 0.08;
    s.elapsed = 0;
    s.duration = timing.current.printMs / 1000;
    s.delay = 0;
    s.carry = 0;
    atSlot(-s.height);
    draw();
    setPhaseBoth("printing");
    wake();
  }, []);
  const tear = (held: boolean) => {
    const s = state.current;
    setTorn(true);
    s.delay = timing.current.tearMs / 1000;
    callbacks.current.onTear?.();
    if (navigator.vibrate) navigator.vibrate(14);
    if (s.reduced) {
      releasePointer();
      setPhaseBoth("idle");
      return;
    }
    setPhaseBoth(held ? "held" : "falling");
    wake();
  };

  React.useEffect(() => {
    const s = state.current;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    s.reduced = motion.matches;
    const motionChange = () => {
      s.reduced = motion.matches;
      if (s.reduced) {
        cancelAnimationFrame(s.frame);
        s.frame = 0;
        s.last = 0;
        releasePointer();
        if (printer.current) printer.current.style.transform = "";
        if (s.phase === "printing" || s.phase === "hanging") { measure(); atSlot(); draw(); setPhaseBoth("hanging"); }
        else if (s.phase === "held" || s.phase === "falling") setPhaseBoth("idle");
      } else wake();
    };
    motion.addEventListener("change", motionChange);
    measure();
    atSlot(-s.height);
    draw();
    const update = () => {
      s.visible = s.inViewport && !document.hidden;
      if (!s.visible) { cancelAnimationFrame(s.frame); s.frame = 0; s.last = 0; return; }
      if (autoPrint && !s.autoPrinted && s.phase === "idle") { s.autoPrinted = true; print(); }
      else wake();
    };
    const observer = new IntersectionObserver(([entry]) => { s.inViewport = entry?.isIntersecting ?? false; update(); }, { threshold: 0.3 });
    if (card.current) observer.observe(card.current);
    const resize = new ResizeObserver(() => {
      measure();
      if (s.phase === "idle") atSlot(-s.height);
      else if (s.phase === "hanging" && s.pointerId < 0) atSlot();
      draw();
    });
    if (card.current) resize.observe(card.current);
    if (paper.current) resize.observe(paper.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      resize.disconnect();
      document.removeEventListener("visibilitychange", update);
      motion.removeEventListener("change", motionChange);
      s.visible = false;
      s.pointerId = -1;
      cancelAnimationFrame(s.frame);
      s.frame = 0;
    };
  }, [autoPrint, print]);

  // Changes to an active order retract the old sheet and print the new content. A torn,
  // idle printer waits for an explicit Print another, preserving the user's completion state.
  const previousContent = React.useRef(contentKey);
  React.useEffect(() => {
    if (previousContent.current === contentKey) return;
    previousContent.current = contentKey;
    if (state.current.phase !== "idle") { state.current.autoPrinted = true; print(); }
  }, [contentKey, print]);

  const local = (event: React.PointerEvent) => {
    const rect = card.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };
  const pointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (s.phase !== "hanging" || s.reduced || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = local(event);
    s.pointerId = event.pointerId;
    s.startX = point.x;
    s.startY = point.y;
    s.grabX = point.x - s.x;
    s.grabY = point.y - s.y;
    s.samples = [{ time: event.timeStamp, x: point.x, y: point.y }];
    wake();
  };
  const pointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (s.pointerId !== event.pointerId) return;
    const point = local(event);
    s.samples.push({ time: event.timeStamp, x: point.x, y: point.y });
    if (s.samples.length > 5) s.samples.shift();
    if (s.phase === "hanging") {
      const distance = point.y - s.startY;
      if (shouldTearReceipt(distance, 0)) { s.grabX = point.x - s.x; s.grabY = point.y - s.y; tear(true); }
      else { s.y = SLOT + dampReceiptPull(distance); s.angle = -Math.atan2(point.x - s.startX, Math.max(30, s.grabY)) * 0.7; }
    } else if (s.phase === "held") { s.x = point.x - s.grabX; s.y = point.y - s.grabY; }
    draw();
    wake();
  };
  const pointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (s.pointerId !== event.pointerId) return;
    const alreadyCancelled = s.phase === "idle" || s.phase === "printing";
    s.pointerId = -1;
    if (paper.current?.hasPointerCapture(event.pointerId)) paper.current.releasePointerCapture(event.pointerId);
    if (alreadyCancelled) return;
    const first = s.samples[0];
    const last = s.samples.at(-1);
    const elapsed = Math.max(16, (last?.time ?? 0) - (first?.time ?? 0)) / 1000;
    const recent = last && event.timeStamp - last.time < 80;
    const vx = recent ? ((last?.x ?? 0) - (first?.x ?? 0)) / elapsed : 0;
    const vy = recent ? ((last?.y ?? 0) - (first?.y ?? 0)) / elapsed : 0;
    if (event.type === "pointercancel") {
      if (s.phase === "held") setPhaseBoth("falling");
      wake();
      return;
    }
    if (s.phase === "held") { s.vx = vx * 0.6; s.vy = vy * 0.6; s.spin = 0.6 + vx * 0.002; setPhaseBoth("falling"); }
    else if (s.phase === "hanging" && shouldTearReceipt(0, vy)) { s.vx = vx * 0.5; s.vy = vy * 0.5; s.spin = vx * 0.004; tear(false); }
    else if (s.phase === "hanging") { s.vy = 0; s.vx = 0; }
    wake();
  };

  React.useEffect(() => {
    if (!keyboardFocus.current) return;
    if (phase === "hanging") tearButton.current?.focus({ preventScroll: true });
    else if (phase === "idle") { keyboardFocus.current = false; printButton.current?.focus({ preventScroll: true }); }
  }, [phase]);
  const printFromButton = (event: React.MouseEvent<HTMLButtonElement>) => {
    keyboardFocus.current = event.detail === 0;
    state.current.autoPrinted = true;
    print();
  };
  const tearKey = () => {
    if (state.current.phase === "hanging") {
      keyboardFocus.current = true;
      state.current.spin = 1.2;
      state.current.vy = 100;
      tear(false);
    }
  };

  // Measure the actual paper so longer orders and alternate locales never hide their totals,
  // barcode or actions. A style height remains an explicit caller override.
  const printerHeight = Math.max(480, SLOT * 2 + paperHeight + 52);
  const status = phase === "printing" ? "Printing…" : phase === "hanging" || phase === "held" ? "Pull down to tear" : "Ready";
  const titleId = React.useId();
  const labelledBy = props["aria-label"] || props["aria-labelledby"] ? undefined : titleId;
  return (
    <div
      {...props}
      ref={card}
      data-slot="receipt-printer"
      data-phase={phase}
      data-order={generatedOrder}
      className={cn("relative w-72 max-w-full select-none overflow-hidden rounded-3xl border border-outline bg-elevation-2", className)}
      style={{ height: printerHeight, ...props.style }}
      role="group"
      aria-labelledby={props["aria-labelledby"] ?? labelledBy}
    >
      <div className={cn("absolute inset-x-0 bottom-0", torn ? "overflow-visible" : "overflow-hidden")} style={{ top: SLOT }}>
        <div
          ref={paper}
          role="document"
          aria-label={`Receipt from ${merchant}, order ${generatedOrder}`}
          aria-hidden={phase === "idle"}
          data-receipt-paper
          data-print-ms={duration}
          data-tear-ms={timing.current.tearMs}
          className={cn(
            "absolute top-0 w-(--receipt-paper-width,14rem) max-w-[calc(100%-2rem)] bg-elevation-3 shadow-md",
            phase === "hanging" && !state.current.reduced && "cursor-grab active:cursor-grabbing",
            phase === "held" && "cursor-grabbing",
            phase === "idle" && tornRef.current && "invisible",
          )}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={pointerUp}
          onLostPointerCapture={pointerUp}
          style={{ left: 0, transformOrigin: "0 0", transform: "translate3d(0,-100%,0)", ...paperMask, backgroundImage: texture, touchAction: "none" }}
        >
          {!torn ? <span aria-hidden className="absolute inset-x-1 top-1 border-t-2 border-dotted border-outline" /> : null}
          <Receipt merchant={merchant} merchantNote={merchantNote} order={generatedOrder} date={date} items={items} tax={tax} currency={currency} locale={locale} showBarcode={showBarcode} />
        </div>
      </div>
      <div ref={printer} className="absolute inset-x-0 top-0 z-10 h-16 border-b border-outline bg-elevation-5">
        <div className="flex items-center justify-between gap-2 px-5 pt-4"><span id={titleId} className="typ-body-bold truncate">{merchant}</span><span className="typ-caption shrink-0">{status}</span></div>
        <div className="absolute inset-x-8 bottom-2 h-1 rounded-full bg-ink" />
      </div>
      <div className="absolute right-3 bottom-3 z-10 flex gap-2">
        {phase === "hanging" ? <Button size="sm" variant="outline" ref={tearButton} onClick={tearKey}>Tear off</Button> : null}
        {phase === "idle" ? <Button size="sm" ref={printButton} onClick={printFromButton}>{torn ? "Print another" : "Print receipt"}</Button> : null}
      </div>
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {phase === "printing" ? `Printing receipt ${generatedOrder}.` : phase === "hanging" ? `Receipt ${generatedOrder} printed. Pull down to tear, or activate Tear off.` : phase === "idle" && torn ? `Receipt ${generatedOrder} torn off.` : ""}
      </p>
    </div>
  );
}

function Receipt({ merchant, merchantNote, order, date, items, tax, currency, locale, showBarcode }: Required<Pick<ReceiptPrinterProps, "merchant" | "merchantNote" | "order" | "date" | "items" | "tax" | "currency" | "locale" | "showBarcode">>) {
  const { bare, money, percent } = React.useMemo(() => receiptNumberFormatter(currency, locale), [currency, locale]);
  const { subtotal, taxAmount, total } = receiptTotals(items, tax);
  const bars = receiptBars(`${order}-${merchant}`);
  return (
    <div className="typ-body px-5 pt-6 pb-8 leading-[1.8]" data-receipt-content>
      <p className="typ-body-bold text-center uppercase tracking-[0.2em]">{merchant}</p>
      <p className="typ-body-muted text-center">{merchantNote}</p>
      <p className="typ-body-muted text-center">{date}</p>
      <p className="typ-body-muted text-center">Order {order}</p>
      <Divider />
      {items.map((item, index) => <LedgerRow key={`${item.name}-${index}`} label={`${item.quantity} × ${item.name}`} value={bare.format(item.quantity * item.price)} />)}
      <Divider />
      <LedgerRow label="Subtotal" value={bare.format(subtotal)} />
      <LedgerRow label={`Tax ${percent.format(tax)}`} value={bare.format(taxAmount)} />
      <p className="typ-body-bold mt-1 flex justify-between gap-3"><span>Total</span><span className="tabular-nums">{money(total)}</span></p>
      {showBarcode ? (
        <div data-receipt-barcode>
          <div aria-hidden className="mt-4 flex h-9 items-stretch justify-center">{bars.map((width, index) => <span key={index} className={index % 2 ? "bg-transparent" : "bg-ink"} style={{ width }} />)}</div>
          <p className="typ-body mt-1 text-center tracking-[0.2em]">{order}</p>
        </div>
      ) : null}
      <p className="typ-body-muted mt-3 text-center">Thank you, come again</p>
    </div>
  );
}

function LedgerRow({ label, value }: { label: string; value: string }) {
  return <p className="flex items-baseline gap-1.5"><span className="typ-body min-w-0">{label}</span><span aria-hidden className="min-w-3 flex-1 -translate-y-1 border-b border-dotted border-ink/30" /><span className="typ-body shrink-0 tabular-nums">{value}</span></p>;
}
function Divider() { return <div aria-hidden className="my-2 border-t border-dashed border-ink/30" />; }
