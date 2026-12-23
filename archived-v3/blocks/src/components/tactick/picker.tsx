import { useMemo, useState, type ReactNode } from "react";
import { Check, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover/popover";
import { Button } from "../design-elements/atoms/button/button";
import { Input } from "../design-elements/atoms/input/input";
import { Text } from "../ui/text/text";

export interface PickerOption {
  id: string;
  label: string;
  icon?: ReactNode;
  hint?: string;
}

interface Common {
  options: PickerOption[];
  trigger: ReactNode;
  searchable?: boolean;
  placeholder?: string;
  /** Extra first row that clears the value (e.g. "No assignee"). */
  clearLabel?: string;
  disabled?: boolean;
  align?: "start" | "center" | "end";
  /** Footer slot (e.g. "Create label…"). */
  footer?: ReactNode;
}
type Single = Common & { multiple?: false; value: string | null; onChange: (v: string | null) => void };
type Multi = Common & { multiple: true; value: string[]; onChange: (v: string[]) => void };
export type PickerProps = Single | Multi;

/** Searchable single/multi select in a popover. Trigger is any button node (see PickerTrigger). */
export function Picker(props: PickerProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const shown = useMemo(() => props.options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase())), [props.options, q]);
  const isSel = (id: string) => (props.multiple ? props.value.includes(id) : props.value === id);

  const pick = (id: string) => {
    if (props.multiple) props.onChange(props.value.includes(id) ? props.value.filter((x) => x !== id) : [...props.value, id]);
    else {
      props.onChange(id);
      setOpen(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ("");
      }}
    >
      <PopoverTrigger asChild disabled={props.disabled}>
        {props.trigger as any}
      </PopoverTrigger>
      <PopoverContent
        align={props.align ?? "start"}
        size="md"
        padding="none"
        onOpenAutoFocus={(e) => {
          if (!props.searchable) e.preventDefault();
        }}
      >
        {props.searchable ? (
          <div className="flex items-center gap-2 border-b border-outline px-2.5 py-1">
            <Search className="size-3.5 shrink-0 text-ink-muted" />
            <Input autoFocus size="sm" appearance="bare" value={q} onChange={(e) => setQ(e.target.value)} placeholder={props.placeholder ?? "Search…"} />
          </div>
        ) : null}
        <div className="flex max-h-64 flex-col overflow-y-auto p-1" role="listbox">
          {!props.multiple && props.clearLabel ? (
            <Button
              type="button"
              variant="muted"
              size="field"
              width="full"
              align="start"
              onClick={() => {
                props.onChange(null);
                setOpen(false);
              }}
            >
              {props.clearLabel}
              {props.value === null ? <Check className="ml-auto size-3.5" /> : null}
            </Button>
          ) : null}
          {shown.map((o) => (
            <Button key={o.id} type="button" role="option" aria-selected={isSel(o.id)} variant="subtle" size="field" width="full" align="start" onClick={() => pick(o.id)}>
              {o.icon}
              <span className="truncate">{o.label}</span>
              {o.hint ? <span className="ml-1 truncate text-xs text-ink-muted">{o.hint}</span> : null}
              {isSel(o.id) ? <Check className="ml-auto size-3.5 shrink-0" /> : null}
            </Button>
          ))}
          {!shown.length ? (
            <Text variant="caption" align="center" className="px-2 py-3">
              No matches
            </Text>
          ) : null}
        </div>
        {props.footer ? <div className="border-t border-outline p-1">{props.footer}</div> : null}
      </PopoverContent>
    </Popover>
  );
}

/** Plain popover with arbitrary content (date pickers, small forms). */
export function PopoverBox({ trigger, children, align = "start", size = "sm" }: { trigger: ReactNode; children: ReactNode; align?: "start" | "end"; size?: "sm" | "md" | "lg" }) {
  return (
    <Popover>
      <PopoverTrigger asChild>{trigger as any}</PopoverTrigger>
      <PopoverContent align={align} size={size} padding="md">
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** Borderless button used as a Picker/PopoverBox trigger. */
export function PickerTrigger({ children, ...props }: Omit<React.ComponentProps<typeof Button>, "variant" | "size">) {
  return (
    <Button type="button" variant="subtle" size="field" {...props}>
      {children}
    </Button>
  );
}
