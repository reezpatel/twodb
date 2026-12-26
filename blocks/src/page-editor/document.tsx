import * as React from "react";
import { List, SmilePlus, X } from "lucide-react";
import { Button } from "../button";
import { EmojiPicker } from "../emoji-picker";
import { IconButton } from "../icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { cn } from "../utils";

export interface DocumentPageProps {
  /** Beside the text if there is room, such as a table of contents. Otherwise a button shows it. */
  aside?: { label: string; content: React.ReactNode };
  /** With the room at the left that `PageEditor` has for its handle. */
  handles?: boolean;
  /** Files that are dropped beside the text. Without it, nothing happens with them. */
  onFiles?: (files: File[]) => void;
  children: React.ReactNode;
}
/** A page to read and write: a column that is not too wide, which scrolls. */
export function DocumentPage({ aside, handles, onFiles, children }: DocumentPageProps) {
  const [open, setOpen] = React.useState(false);
  const [over, setOver] = React.useState(false);
  const has = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  return (
    <div
      data-slot="document-page"
      className={cn("@container min-h-0 min-w-0 flex-1 overflow-y-auto", over && "shadow-[inset_0_0_0_2px_var(--ion-deep)]")}
      onDragOver={(e) => {
        if (!has(e)) return;
        // Otherwise the browser would open the file instead of this page.
        e.preventDefault();
        setOver(!!onFiles);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      // Before the text gets it, which keeps it to itself.
      onDropCapture={() => setOver(false)}
      onDrop={(e) => {
        if (!has(e) || e.isDefaultPrevented()) return;
        e.preventDefault();
        onFiles?.([...e.dataTransfer.files]);
      }}
    >
      {aside ? (
        <div className="sticky top-0 z-10 h-0 @[60rem]:hidden">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <IconButton label={aside.label} size="lg" variant="outline" className="absolute top-2 right-2">
                <List />
              </IconButton>
            </PopoverTrigger>
            <PopoverContent align="end" aria-label={aside.label} onCloseAutoFocus={(e) => e.preventDefault()} onClick={() => setOpen(false)}>
              <div className="max-h-[60dvh] overflow-y-auto">{aside.content}</div>
            </PopoverContent>
          </Popover>
        </div>
      ) : null}
      <div className="mx-auto flex min-h-full w-full max-w-[68rem] justify-center">
        <div className={cn("flex min-w-0 max-w-[50rem] flex-1 flex-col pt-6 pr-4 pb-6 sm:pr-10", handles ? "pl-2 sm:pl-3" : "pl-4 sm:pl-10")}>{children}</div>
        {aside ? <aside className="sticky top-0 hidden max-h-dvh w-56 shrink-0 self-start overflow-y-auto py-8 pr-4 @[60rem]:block">{aside.content}</aside> : null}
      </div>
    </div>
  );
}

export interface PageTitleProps {
  title: string;
  icon: string;
  onTitle: (title: string) => void;
  /** An empty text takes it away. */
  onIcon: (icon: string) => void;
  /** Enter or arrow down: on to the text. */
  onLeave?: () => void;
  readOnly?: boolean;
  /** So many characters, as the server counts them. */
  most?: number;
  ref?: React.Ref<HTMLTextAreaElement>;
}
/** Icon and title above the text of a page. */
export function PageTitle({ title, icon, onTitle, onIcon, onLeave, readOnly, most, ref }: PageTitleProps) {
  const field = React.useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = React.useState(false);
  React.useImperativeHandle(ref, () => field.current!, []);
  // As high as the text, also when the page gets narrower.
  const fit = React.useCallback(() => {
    const e = field.current;
    if (!e) return;
    e.style.height = "0";
    e.style.height = `${e.scrollHeight}px`;
  }, []);
  React.useLayoutEffect(fit, [fit, title]);
  React.useEffect(() => {
    let width = 0;
    const size = new ResizeObserver(([e]) => {
      if (e!.contentRect.width === width) return;
      width = e!.contentRect.width;
      fit();
    });
    size.observe(field.current!);
    return () => size.disconnect();
  }, [fit]);
  const pick = (next: string) => (onIcon(next), setOpen(false));
  return (
    <div data-slot="page-title" className="mb-3 font-sans">
      {readOnly ? (
        icon ? <span aria-hidden className="mb-1 block text-4xl leading-12">{icon}</span> : null
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            {icon ? (
              <button type="button" aria-label={`Icon ${icon}, change it`} className="mb-1 -ml-1 flex size-12 items-center justify-center rounded-md text-4xl leading-none outline-none hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-ion-deep">
                {icon}
              </button>
            ) : (
              <button type="button" className="mb-1 -ml-1.5 flex h-7 items-center gap-1.5 rounded-sm px-1.5 text-[13px] text-ink-muted outline-none hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep pointer-coarse:h-10 [&_svg]:size-4">
                <SmilePlus /> Add an icon
              </button>
            )}
          </PopoverTrigger>
          <PopoverContent size="auto" padding="none" aria-label="Icon">
            <EmojiPicker onPick={pick} />
            {icon ? (
              <div className="border-t border-outline p-1">
                <Button variant="quiet" size="compact" width="full" align="start" onClick={() => pick("")}>
                  <X /> No icon
                </Button>
              </div>
            ) : null}
          </PopoverContent>
        </Popover>
      )}
      <h1>
        <textarea
          ref={field}
          rows={1}
          aria-label="Title"
          placeholder="Untitled"
          value={title}
          readOnly={readOnly}
          maxLength={most}
          onChange={(e) => onTitle(e.target.value.replace(/[\r\n]+/g, " "))}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            const { selectionStart: at, selectionEnd: to, value } = e.currentTarget;
            const down = e.key === "ArrowDown" && at === to && at === value.length;
            if (e.key !== "Enter" && !down) return;
            e.preventDefault();
            onLeave?.();
          }}
          className="block w-full resize-none overflow-hidden bg-transparent text-3xl leading-10 font-bold tracking-tight text-ink outline-none placeholder:text-ink-muted"
        />
      </h1>
    </div>
  );
}
