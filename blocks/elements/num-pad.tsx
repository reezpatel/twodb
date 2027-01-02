import * as React from "react";
import { ArrowUp, Check, Delete } from "lucide-react";
import { Avatar } from "../src/avatar";
import { Button } from "../src/button";
import { Card } from "../src/card";
import { cn } from "../src/utils";
import { amountAccessibleValue, amountFormatter, amountGlyphs, amountNotation, appendAmountKey, type AmountCharacter } from "../src/amount";

export interface NumPadRecipient { name: string; handle?: string; src?: string }
export interface NumPadProps extends Omit<React.ComponentProps<"div">, "children" | "defaultValue" | "onChange" | "onSubmit"> {
  label?: string;
  recipient?: NumPadRecipient;
  currency?: string;
  locale?: string;
  max?: number;
  /** `null` leaves the balance out. */
  balance?: number | null;
  presets?: number[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string, amount: number) => void;
  onSubmit?: (amount: number) => void;
  submitLabel?: string | ((amount: number, formatted: string) => React.ReactNode);
  emptySubmitLabel?: React.ReactNode;
  sentLabel?: string | ((amount: number, formatted: string) => React.ReactNode);
  disabled?: boolean;
  /** How long the submitted amount stays visible. Zero keeps it until the next key. */
  confirmationDuration?: number;
}

const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];
const numberOf = (text: string) => Number.parseFloat(text || "0");

/** A touch-friendly numeric keypad with locale-aware money display and optional recipient and submission. */
export function NumPad({ label = "Amount", recipient, currency = "INR", locale = "en-IN", max = 2500, balance = 3204.18, presets = [20, 50, 100], value: controlled, defaultValue = "", onValueChange, onSubmit, submitLabel = "Send", emptySubmitLabel = "Enter an amount", sentLabel = "Sent", disabled = false, confirmationDuration = 1600, className, onKeyDown, ...props }: NumPadProps) {
  const [internal, setInternal] = React.useState(defaultValue);
  const [capped, setCapped] = React.useState(false);
  const [sent, setSent] = React.useState<number | null>(null);
  const [refusal, setRefusal] = React.useState(0);
  const submitted = React.useRef(false);
  const positions = React.useRef(new Map<string, AmountCharacter>());
  const nextId = React.useRef(1);
  const capTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const sentTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const refusalTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const frame = React.useRef<HTMLDivElement>(null);
  const amount = React.useRef<HTMLDivElement>(null);
  const [fit, setFit] = React.useState(1);
  const value = controlled ?? internal;
  const numeric = numberOf(value);
  const empty = !value || numeric === 0;
  const notation = React.useMemo(() => amountNotation(currency, locale), [currency, locale]);
  const money = React.useMemo(() => amountFormatter(currency, locale, { trailingZeroDisplay: "stripIfInteger" }), [currency, locale]);
  const characters = React.useMemo(() => {
    const result: AmountCharacter[] = [];
    for (const char of value) {
      const previous = result.at(-1);
      const id = `${previous?.id ?? 0}-${char}`;
      const found = positions.current.get(id) ?? { id: nextId.current++, char };
      positions.current.set(id, found);
      result.push(found);
    }
    return result;
  }, [value]);
  const glyphs = React.useMemo(() => amountGlyphs(characters, notation), [characters, notation]);
  React.useEffect(() => {
    if (!submitted.current) setSent(null);
    submitted.current = false;
    setCapped(false);
  }, [value]);
  React.useEffect(() => { if (disabled) { clearTimeout(sentTimer.current); setSent(null); } }, [disabled]);
  const clearSent = () => { clearTimeout(sentTimer.current); setSent(null); };
  const update = React.useCallback((next: string) => {
    if (controlled === undefined) setInternal(next);
    onValueChange?.(next, numberOf(next));
  }, [controlled, onValueChange]);
  React.useEffect(() => {
    const typed = sent === null ? value : "";
    const normalized = typed.replaceAll(",", ".");
    const point = normalized.indexOf(".");
    const decimals = point === -1 ? 0 : normalized.length - point - 1;
    const trimmed = normalized.length > 1 && normalized.startsWith("0") && normalized[1] !== "." ? normalized.slice(1) : normalized;
    const valid = trimmed && decimals <= notation.digits;
    if (typed && (typed !== normalized || trimmed !== normalized || !valid)) { clearSent(); update(valid ? trimmed : ""); }
  }, [value, sent, update, notation.digits, max]);
  React.useEffect(() => () => { clearTimeout(capTimer.current); clearTimeout(sentTimer.current); clearTimeout(refusalTimer.current); }, []);
  React.useLayoutEffect(() => {
    const outer = frame.current;
    const inner = amount.current;
    if (!outer || !inner) return;
    let animation: number | undefined;
    const resize = () => {
      if (animation !== undefined) cancelAnimationFrame(animation);
      animation = requestAnimationFrame(() => setFit(Math.min(1, outer.clientWidth / Math.max(1, inner.scrollWidth))));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(outer);
    observer.observe(inner);
    return () => { observer.disconnect(); if (animation !== undefined) cancelAnimationFrame(animation); };
  }, [value, currency, locale]);
  const refuse = (showCap: boolean) => {
    if (showCap) {
      setCapped(true);
      clearTimeout(capTimer.current);
      capTimer.current = setTimeout(() => setCapped(false), 1800);
    }
    setRefusal((current) => current + 1);
    clearTimeout(refusalTimer.current);
    refusalTimer.current = setTimeout(() => setRefusal(0), 360);
  };
  const press = (key: string) => {
    if (disabled) return;
    const typed = sent === null ? value : "";
    clearSent();
    if (key === "back") { update(typed.slice(0, -1)); setCapped(false); return; }
    const next = appendAmountKey(typed, key, notation.digits, Math.max(7, String(Math.floor(max)).length));
    if (next === null) { refuse(false); return; }
    if (numberOf(next) > max) { refuse(true); return; }
    update(next);
    setCapped(false);
  };
  const choose = (preset: number) => {
    if (disabled) return;
    clearSent();
    setCapped(false);
    update(String(Math.min(preset, max)));
  };
  const submit = () => {
    if (disabled || sent !== null) return;
    if (empty || numeric <= 0) { refuse(false); return; }
    onSubmit?.(numeric);
    submitted.current = true;
    setSent(numeric);
    clearTimeout(sentTimer.current);
    if (confirmationDuration > 0) sentTimer.current = setTimeout(() => { update(""); setSent(null); }, confirmationDuration);
  };
  const keyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const key = /^\d$/.test(event.key) ? event.key : event.key === "." || event.key === "," ? "." : event.key === "Backspace" ? "back" : undefined;
    if (key) { event.preventDefault(); press(key); }
  };
  const labelFor = (label: string | ((amount: number, formatted: string) => React.ReactNode), amount: number) => typeof label === "function" ? label(amount, money(amount)) : label;
  return <Card data-slot="num-pad" data-state={sent !== null ? "sent" : empty ? "empty" : "editing"} className={cn("w-full max-w-xs rounded-3xl bg-elevation-2 p-5", disabled && "opacity-45", className)} onKeyDown={keyboard} {...props}>
    {recipient ? <div className="flex items-center gap-3"><Avatar name={recipient.name} src={recipient.src} /><div className="min-w-0"><p className="typ-caption">Send to</p><p className="typ-body-bold truncate">{recipient.name}{recipient.handle ? <span className="typ-caption ml-1.5">{recipient.handle}</span> : null}</p></div></div> : <p className="typ-caption-strong">{label}</p>}
    <div ref={frame} className="relative mt-6 flex h-20 min-w-0 items-center justify-center overflow-hidden">
      <output aria-live="polite" className="sr-only" aria-label={label}>{amountAccessibleValue(value, currency, locale)}</output>
      <div ref={amount} aria-hidden data-slot="num-pad-amount" className="typ-display flex origin-center items-baseline whitespace-nowrap tabular-nums transition-transform duration-200 ease-out motion-reduce:transition-none" style={{ transform: `scale(${fit})` }}>
        <span className={cn("inline-flex items-baseline", refusal > 0 && "num-pad-refuse")} key={refusal}>
        {!notation.signAfter ? <span className="typ-heading-2-muted mr-0.5">{notation.sign}</span> : null}
        {empty ? <span className="typ-heading-2-muted">0</span> : glyphs.map((glyph) => <span key={glyph.key} className={cn("inline-block num-pad-digit", glyph.kind !== "digit" && "typ-heading-2-muted")}>{glyph.char}</span>)}
        {notation.signAfter ? <span className="typ-heading-2-muted ml-2">{notation.sign}</span> : null}
        </span>
      </div>
    </div>
    <p aria-live="polite" className={cn("h-5 text-center", capped ? "typ-danger-body" : "typ-caption")}>{capped ? `Up to ${money(max)} per transfer` : balance === null ? null : `Balance ${amountFormatter(currency, locale)(balance)}`}</p>
    {presets.length ? <div className="mt-4 flex flex-wrap justify-center gap-2">{presets.map((preset) => <Button key={preset} variant="outline" size="sm" shape="pill" disabled={disabled} onClick={() => choose(preset)}>{money(preset)}</Button>)}</div> : null}
    <div role="group" aria-label={`${label} keypad`} className="mt-4 grid grid-cols-3 gap-1">
      {keys.map((key) => <Button key={key} type="button" size={key === "back" ? "iconLg" : "lg"} variant="ghost" disabled={disabled} aria-label={key === "back" ? "Delete last digit" : key === "." ? "Decimal point" : key} className={cn("w-full", key === "." && notation.digits === 0 && "invisible")} onClick={() => press(key)}>{key === "back" ? <Delete aria-hidden /> : key === "." ? notation.point : key}</Button>)}
    </div>
    {onSubmit ? <div className="mt-3"><Button size="md" width="full" variant={sent !== null ? "success" : "primary"} disabled={disabled} aria-disabled={empty || sent !== null || disabled} onClick={submit}><span key={sent === null ? "send" : "sent"} role="presentation" className="num-pad-confirmation inline-flex items-center gap-2">{sent === null ? <><ArrowUp aria-hidden />{empty ? emptySubmitLabel : <>{labelFor(submitLabel, numeric)} {money(numeric)}</>}</> : <><Check aria-hidden />{labelFor(sentLabel, sent)} {money(sent)}</>}</span></Button></div> : null}
  </Card>;
}
