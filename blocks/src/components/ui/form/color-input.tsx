import * as React from "react";

export interface ColorInputProps extends Omit<React.ComponentProps<"input">, "type" | "value" | "onChange"> {
  value: string;
  onChange: (color: string) => void;
}

/** Round colour swatch that opens the native colour picker. */
function ColorInput({ value, onChange, title = "Change color", ...props }: ColorInputProps) {
  return (
    <label data-slot="color-input" className="relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center" title={title}>
      <span className="size-4 rounded-full ring-1 ring-black/10" style={{ background: value }} />
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Color" {...props} />
    </label>
  );
}

export { ColorInput };
