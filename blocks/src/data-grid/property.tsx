import * as React from "react";
import { Pencil } from "lucide-react";
import { IconButton } from "../icon-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../compound/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { cn } from "../utils";

/** Properties of a page or row, below each other. */
export const PropertyList = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <dl aria-label={label} data-slot="property-list" className="typ-body mb-3 flex flex-col gap-0.5 ">
    {children}
  </dl>
);
/** One of them. Its name opens a menu, if there is one. */
export function Property({ name, icon, menu, asks, children }: { name: string; icon?: React.ReactNode; menu?: () => React.ReactNode; /** Needs an answer of the user. */ asks?: boolean; children: React.ReactNode }) {
  const look = "typ-body-muted flex min-h-8 w-full min-w-0 items-center gap-2 rounded-sm px-1.5 text-left [&_svg]:size-4 [&_svg]:shrink-0 pointer-coarse:min-h-10";
  const inner = (
    <>
      {icon}
      <span role="presentation" className="truncate leading-5">{name}</span>
    </>
  );
  const [open, setOpen] = React.useState(false);
  return (
    <div data-slot="property" data-property={name} className={cn("grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)] items-start gap-2 rounded-sm sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]", asks && "bg-warning/15")}>
      <dt role="presentation" className="min-w-0">
        {menu ? (
          <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={`${name}, property`} className={cn(look, "outline-none hover:bg-ink/[0.05] focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]")}>{inner}</button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" collisionPadding={8}>{open ? menu() : null}</DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className={look}>{inner}</span>
        )}
      </dt>
      <dd role="presentation" className="min-w-0">{children}</dd>
    </div>
  );
}
const valueLook = "typ-body flex min-h-8 w-full min-w-0 items-center rounded-sm px-2 py-1 text-left leading-5 [overflow-wrap:anywhere] pointer-coarse:min-h-10";
/** A value that cannot be changed. */
export const PropertyValue = ({ children }: { children?: React.ReactNode }) => <div className={valueLook}>{children ?? <span className="typ-hint">Empty</span>}</div>;
/** A value that is chosen in something that opens. */
export function PropertyButton({ label, content, children, beside }: { label: string; content: (close: () => void) => React.ReactNode; children?: React.ReactNode; /** Shown before a small button, for values that can be pressed themselves. */ beside?: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {beside ? <div className={cn(valueLook, "gap-1")}>{beside}<PopoverTrigger asChild><IconButton label={`Change ${label}`} size="sm"><Pencil /></IconButton></PopoverTrigger></div> : (
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Change ${label}`} className={cn(valueLook, "outline-none hover:bg-ink/[0.05] focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]")}>
          {children ?? <span className="typ-hint">Empty</span>}
        </button>
      </PopoverTrigger>
      )}
      <PopoverContent aria-label={label} collisionPadding={8}>{open ? content(() => setOpen(false)) : null}</PopoverContent>
    </Popover>
  );
}
export interface PropertyInputProps {
  label: string;
  type: "text" | "lines" | "number" | "date" | "datetime-local" | "url";
  value: string;
  /** Leaving the field or pressing Enter saves. */
  onSave: (text: string) => void;
  problem?: (text: string) => string | undefined;
  /** Something was written that is not saved yet. */
  onDirty?: (dirty: boolean) => void;
}
/** Writing a value. What somebody else changes meanwhile does not disturb it. */
export function PropertyInput({ label, type, value, onSave, problem, onDirty }: PropertyInputProps) {
  const [text, setText] = React.useState<string>();
  const [error, setError] = React.useState<string>();
  const field = React.useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const id = React.useId();
  const shown = text ?? value;
  const write = (t: string | undefined) => (setText(t), setError(undefined), onDirty?.(t !== undefined));
  const save = () => {
    if (text === undefined) return;
    const p = problem?.(text);
    if (p) return setError(p);
    if (text !== value) onSave(text);
    write(undefined);
  };
  React.useLayoutEffect(() => {
    const f = field.current;
    if (!f || type !== "lines") return;
    f.style.height = "0";
    f.style.height = `${f.scrollHeight}px`;
  }, [shown, type]);
  const props = {
    ref: field,
    "aria-label": label,
    "aria-invalid": !!error,
    "aria-describedby": error ? id : undefined,
    value: shown,
    placeholder: "Empty",
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => write(e.target.value),
    onBlur: save,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape" && text !== undefined) e.stopPropagation(), write(undefined);
      else if (e.key === "Enter" && !(type === "lines" && (e.shiftKey || e.altKey))) save();
      else return;
      e.preventDefault();
    },
    className: cn(valueLook, "block resize-none bg-transparent outline-none placeholder:typ-hint hover:bg-ink/[0.05] focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)] aria-invalid:shadow-[inset_0_0_0_2px_var(--destructive)]", type === "lines" && "overflow-hidden py-1.5"),
  };
  return (
    <>
      {type === "lines" ? <textarea rows={1} {...props} /> : <input type={type === "date" || type === "datetime-local" ? type : "text"} inputMode={type === "number" ? "decimal" : type === "url" ? "url" : undefined} {...props} />}
      {error ? <p id={id} role="alert" className="typ-danger px-2 pt-0.5 ">{error}</p> : null}
    </>
  );
}

/** Two people changed the same: both values, and the user chooses. It takes nothing away from the keyboard. */
export function TwoValues({ of, by = "Somebody else", mine, theirs, onKeep }: { /** What it is about. */ of: string; by?: string; mine: React.ReactNode; theirs: React.ReactNode; onKeep: (which: "mine" | "theirs") => void }) {
  return (
    <div role="group" aria-label={`Two values of ${of}`} data-slot="two-values" className="typ-body flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-warning/60 bg-[color-mix(in_oklab,var(--warning)_12%,var(--paper))] px-3 py-2 leading-5 ">
      <p role="alert" className="typ-body-bold min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">{by} has changed “{of}” too.</p>
      {([["mine", "Yours", mine], ["theirs", "Theirs", theirs]] as const).map(([which, name, value]) => (
        <div key={which} className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 typ-hint">{name}:</span>
          <span role="presentation" className="min-w-0 max-w-60 truncate">{value}</span>
          <button type="button" onClick={() => onKeep(which)} className="typ-caption-strong shrink-0 rounded-sm border border-ink/30 bg-paper px-2.5 py-1 outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep pointer-coarse:py-2">
            Keep {name.toLowerCase()}
          </button>
        </div>
      ))}
    </div>
  );
}
