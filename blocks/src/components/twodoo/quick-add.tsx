import { CornerDownLeft, Plus } from "lucide-react";
import * as React from "react";
import { Badge, type BadgeTone } from "../design-elements/atoms/badge/badge";
import { IconButton } from "../ui/icon-button/icon-button";
import { Input } from "../design-elements/atoms/input/input";
import { cn } from "../../lib/utils";

export interface QuickAddChip {
  key: string;
  text: string;
  tone: BadgeTone;
}

export interface QuickAddInputProps {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  busy?: boolean;
  /** Live-parsed preview chips shown under the input while typing. */
  chips?: QuickAddChip[];
  /** Syntax help shown under the empty, focused input. */
  help?: React.ReactNode;
}

/** Smart add-task input: live parsed chips + optional syntax help. */
function QuickAddInput({ value, onChange, onSubmit, placeholder, busy, chips = [], help }: QuickAddInputProps) {
  const [focused, setFocused] = React.useState(false);
  return (
    <div data-slot="quick-add" className="px-4 pb-2">
      <div className={cn("flex items-center gap-2 rounded-lg border border-outline bg-paper px-3 py-1 shadow-sm transition-colors", value && "border-ion-deep/50")}>
        <Plus className="size-4 shrink-0 text-ink-muted" />
        <Input
          appearance="bare"
          size="md"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit();
            if (e.key === "Escape") onChange("");
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          placeholder={placeholder}
        />
        {value ? <IconButton label="Add (Enter)" variant="solid" size="sm" disabled={busy} onClick={onSubmit}><CornerDownLeft /></IconButton> : null}
      </div>
      {value && chips.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-1">
          {chips.map((c) => (
            <Badge key={c.key} tone={c.tone}>
              {c.text}
            </Badge>
          ))}
        </div>
      ) : null}
      {focused && !value && help ? <div className="mt-1.5 px-1 text-[11px] leading-relaxed text-ink-muted/80">{help}</div> : null}
    </div>
  );
}

export { QuickAddInput };
