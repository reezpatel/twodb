import { cn } from "./utils";

/** For labels, calendars and accounts. Dark enough to be seen on light, light enough on dark. */
export const PALETTE = [
  { value: "#4f63ad", name: "Blue" },
  { value: "#2f8f9d", name: "Teal" },
  { value: "#3f8a5c", name: "Green" },
  { value: "#8a8f2f", name: "Olive" },
  { value: "#b4791f", name: "Amber" },
  { value: "#c4603a", name: "Orange" },
  { value: "#c8323f", name: "Red" },
  { value: "#b14a86", name: "Pink" },
  { value: "#7d56b5", name: "Violet" },
  { value: "#71717a", name: "Gray" },
] as const;

/** Colors can come from other people, so only plain ones get into a style. */
export function safeColor(color: string | null | undefined): string {
  return color && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? color : "#71717a";
}

/** A small mark in the color of a label, calendar or account. */
export function ColorDot({ color, size = "md" }: { color: string | null | undefined; size?: "sm" | "md" }) {
  return <span aria-hidden data-slot="color-dot" className={cn("inline-block shrink-0 rounded-full", size === "sm" ? "size-2" : "size-2.5")} style={{ background: safeColor(color) }} />;
}

export interface ColorPickerProps {
  value: string;
  onChange: (color: string) => void;
  label?: string;
}

/** One of a few colors. */
export function ColorPicker({ value, onChange, label = "Color" }: ColorPickerProps) {
  const known = PALETTE.some((c) => c.value === value);
  const all = known || !value ? PALETTE : [{ value: safeColor(value), name: "Now" }, ...PALETTE];
  return (
    <div role="radiogroup" aria-label={label} data-slot="color-picker" className="flex flex-wrap gap-1.5">
      {all.map((c) => (
        <button
          key={c.value}
          type="button"
          role="radio"
          aria-checked={c.value === value}
          aria-label={c.name}
          title={c.name}
          onClick={() => onChange(c.value)}
          className="flex size-7 items-center justify-center rounded-full border-2 border-transparent outline-none focus-visible:outline-2 focus-visible:outline-ion-deep aria-checked:border-ink"
        >
          <span role="presentation" className="size-5 rounded-full" style={{ background: c.value }} />
        </button>
      ))}
    </div>
  );
}

/** A word with a color, such as a label. */
export function Tag({ color, children, onRemove, removeLabel }: { color?: string | null; children: string; onRemove?: () => void; removeLabel?: string }) {
  const c = safeColor(color);
  return (
    <span
      data-slot="tag"
      className="typ-body inline-flex h-5 max-w-40 min-w-0 items-center gap-1 rounded-[4px] px-1.5 leading-none "
      style={{ background: `color-mix(in oklab, ${c} 22%, transparent)` }}
    >
      <span role="presentation" className="truncate leading-4">{children}</span>
      {onRemove ? (
        <button type="button" aria-label={removeLabel ?? `Remove ${children}`} onClick={onRemove} className="-mr-0.5 size-4 shrink-0 rounded-[3px] outline-none hover:bg-ink/15 focus-visible:outline-2 focus-visible:outline-ion-deep">
          ×
        </button>
      ) : null}
    </span>
  );
}
