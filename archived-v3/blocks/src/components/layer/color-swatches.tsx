import { Button } from "../design-elements/atoms/button/button";

export const DEFAULT_SWATCHES = ["#ffffff", "#fde68a", "#fecaca", "#fed7aa", "#bbf7d0", "#bfdbfe", "#ddd6fe", "#fbcfe8", "#e2e8f0"];

export interface ColorSwatchesProps {
  value?: string;
  onPick(color: string | null): void;
  allowClear?: boolean;
  colors?: readonly string[];
}

/** Row of colour dots, with an optional "reset". */
export function ColorSwatches({ value, onPick, allowClear, colors = DEFAULT_SWATCHES }: ColorSwatchesProps) {
  return (
    <div className="flex flex-wrap items-center gap-1" data-slot="color-swatches">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`Colour ${c}`}
          aria-pressed={value === c}
          onClick={() => onPick(c)}
          className={`size-5 rounded-full border outline-none focus-visible:outline-2 focus-visible:outline-ion-deep ${value === c ? "border-ink ring-2 ring-ion-deep" : "border-outline"}`}
          style={{ background: c }}
        />
      ))}
      {allowClear ? (
        <Button variant="ghost" size="sm" onClick={() => onPick(null)}>
          Reset
        </Button>
      ) : null}
    </div>
  );
}
