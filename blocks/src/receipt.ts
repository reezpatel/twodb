import { amountFormatter, amountNotation } from "./amount.ts";

export interface ReceiptItem { name: string; quantity: number; price: number }

export function receiptTotals(items: ReceiptItem[], tax: number) {
  const subtotal = items.reduce((total, item) => total + item.quantity * item.price, 0);
  const taxAmount = subtotal * tax;
  return { subtotal, taxAmount, total: subtotal + taxAmount };
}

export function receiptNumberFormatter(currency: string, locale: string) {
  const digits = amountNotation(currency, locale).digits;
  const bare = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return { bare, money: amountFormatter(currency, locale), percent: new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 3 }) };
}

export const dampReceiptPull = (distance: number, maximum = 18) => Math.min(maximum - 1e-10, maximum * (1 - Math.exp(-Math.max(0, distance) / maximum)));
export function shouldTearReceipt(distance: number, velocity: number): boolean { return distance > 72 || velocity > 900; }

/** Animation durations are never negative or non-finite. Zero means immediate. */
export function receiptDuration(milliseconds: number): number {
  return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : 0;
}

/** FNV-1a: deterministic order numbers and barcodes across renders and runtimes. */
export function receiptHash(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index++) { hash ^= seed.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return hash >>> 0;
}

export function receiptOrder(seed: string, prefix = "RC"): string { return `${prefix}-${receiptHash(seed) % 90000 + 10000}`; }

/** Alternating bar widths. The renderer places them adjacent, without extra gaps. */
export function receiptBars(seed: string, count = 46): number[] {
  let hash = receiptHash(seed);
  return Array.from({ length: Math.max(0, Math.floor(count)) }, () => { hash = Math.imul(hash ^ (hash >>> 15), 2246822519) >>> 0; return hash % 3 + 1; });
}

/**
 * A serrated lower edge while attached, and two torn edges once released.
 * A CSS mask keeps the teeth crisp without assets or extra DOM elements.
 */
export function receiptEdgeMask(torn: boolean, toothWidth = 12, toothDepth = 6): { mask: string; WebkitMask: string } {
  const width = Number.isFinite(toothWidth) && toothWidth > 0 ? toothWidth : 12;
  const depth = Number.isFinite(toothDepth) && toothDepth > 0 ? toothDepth : 0;
  if (depth === 0) return { mask: "linear-gradient(#000 0 0)", WebkitMask: "linear-gradient(#000 0 0)" };
  const edge = (side: "top" | "bottom") => `conic-gradient(from ${side === "bottom" ? "-45deg at 50% 100%" : "135deg at 50% 0"}, #0000, #000 1deg 89deg, #0000 90deg) 50% ${side === "bottom" ? "100%" : "0"} / ${width}px ${depth}px repeat-x`;
  const resting = `${edge("bottom")}, linear-gradient(#000 0 0) 0 0 / 100% calc(100% - ${depth}px) no-repeat`;
  const free = `${edge("top")}, ${edge("bottom")}, linear-gradient(#000 0 0) 0 ${depth}px / 100% calc(100% - ${depth * 2}px) no-repeat`;
  const mask = torn ? free : resting;
  return { mask, WebkitMask: mask };
}

/** Monochrome thermal scan lines, using theme ink over the paper color. */
export function receiptTexture(grain: number): string | undefined {
  const strength = Number.isFinite(grain) ? Math.min(1, Math.max(0, grain)) : 0;
  if (strength === 0) return undefined;
  return `repeating-linear-gradient(180deg, color-mix(in oklab, var(--ink) ${strength * 100}%, transparent) 0 1px, transparent 1px 4px)`;
}
