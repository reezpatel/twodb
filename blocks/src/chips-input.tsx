import * as React from "react";
import { X } from "lucide-react";
import { Input, type InputProps } from "./input";

export interface UnderstoodChip {
  id: string;
  icon: React.ReactNode;
  /** What was understood, such as `Fri, 25 Dec`. */
  label: string;
  /** What it stands for, for screen readers, such as `Due`. */
  kind: string;
}
export interface ChipsInputProps extends Pick<InputProps, "id" | "placeholder" | "autoFocus" | "size" | "disabled" | "startIcon"> {
  label: string;
  value: string;
  onChange: (text: string) => void;
  chips: UnderstoodChip[];
  /** A chip was pressed: it should be plain text again. */
  onChip: (id: string) => void;
  onSubmit: () => void;
  onEscape?: () => void;
  /** Behind the chips, such as where it will go. */
  end?: React.ReactNode;
  /** After the field, such as a button. */
  action?: React.ReactNode;
}

/** A line of text, and what was understood of it as chips below. */
export function ChipsInput({ label, value, onChange, chips, onChip, onSubmit, onEscape, end, action, ...input }: ChipsInputProps) {
  const field = React.useRef<HTMLInputElement>(null);
  return (
    <div data-slot="chips-input" className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Input
          {...input}
          ref={field}
          aria-label={label}
          value={value}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              onSubmit();
            } else if (e.key === "Escape" && onEscape) onEscape();
          }}
        />
        {action}
      </div>
      {chips.length || end ? (
        <div className="typ-body flex min-h-7 flex-wrap items-center gap-1.5 ">
          <ul aria-label="Understood" className="contents">
            {chips.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  aria-label={`${c.kind}: ${c.label}. Make it text`}
                  title="Make it text"
                  // So the field keeps the keyboard.
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onChip(c.id);
                    field.current?.focus();
                  }}
                  className="typ-info flex h-6 max-w-60 items-center gap-1 rounded-full border border-info/25 bg-info/[0.07] px-2 outline-none hover:bg-info/15 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-3 [&_svg]:shrink-0"
                >
                  {c.icon}
                  <span role="presentation" className="truncate">{c.label}</span>
                  <X />
                </button>
              </li>
            ))}
          </ul>
          {end}
        </div>
      ) : null}
    </div>
  );
}
