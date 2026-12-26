import * as React from "react";
import { Search } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "../dialog";
import { Options, type Option } from "./floating";

export interface FindDialogProps {
  title: string;
  placeholder?: string;
  text: string;
  onText: (text: string) => void;
  options: Option[];
  /** Instead of the list while it is empty. */
  empty?: React.ReactNode;
  /** `newTab`: with Ctrl or Cmd. */
  onPick: (id: string, newTab: boolean) => void;
  onClose: () => void;
}
/** Finds one of many by typing. Arrow keys choose, Enter takes it. */
export function FindDialog({ title, placeholder = "Search", text, onText, options, empty, onPick, onClose }: FindDialogProps) {
  const id = React.useId();
  const [active, setActive] = React.useState(0);
  React.useEffect(() => setActive(0), [text]);
  const at = Math.min(active, options.length - 1);
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent size="find" aria-describedby={undefined} showClose={false}>
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <div className="flex shrink-0 items-center gap-2 border-b border-outline px-3">
          <Search aria-hidden className="size-4 shrink-0 text-ink-muted" />
          <input
            autoFocus
            role="combobox"
            aria-expanded={options.length > 0}
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={options.length ? `${id}-${at}` : undefined}
            aria-label={title}
            placeholder={placeholder}
            value={text}
            onChange={(e) => onText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "ArrowDown" && options.length) setActive((at + 1) % options.length);
              else if (e.key === "ArrowUp" && options.length) setActive((at + options.length - 1) % options.length);
              else if (e.key === "Enter" && options[at]) onPick(options[at].id, e.ctrlKey || e.metaKey);
              else return;
              e.preventDefault();
            }}
            className="h-12 min-w-0 flex-1 bg-transparent font-sans text-[15px] text-ink outline-none placeholder:text-ink-muted"
          />
        </div>
        <span role="status" className="sr-only">{options.length ? `${options.length} found` : ""}</span>
        {options.length ? <Options id={id} label={title} wide options={options} active={at} onActive={setActive} onPick={(i) => onPick(options[i]!.id, false)} /> : <div className="p-4 font-sans text-[13px] text-ink-muted">{empty}</div>}
      </DialogContent>
    </Dialog>
  );
}
