import * as React from "react";
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { useTouch } from "../use-touch";
import { cn } from "../utils";

/** What a terminal can be told from outside. */
export interface TerminalControl {
  write(data: Uint8Array | string): void;
  /** Empties it, before everything is written again. */
  reset(): void;
  /** Somebody else has changed the size. */
  resize(columns: number, rows: number): void;
  focus(): void;
}
export interface TerminalViewProps {
  label: string;
  /** `fill` takes the room that is left, `page` stands between other things of a page. */
  height?: "fill" | "page";
  /** Called once, when it can be written to. What it gives is called at the end. */
  onReady: (control: TerminalControl) => void | (() => void);
  onInput?: (text: string) => void;
  /** So many letters fit now. */
  onSize?: (columns: number, rows: number) => void;
}

/** The colors of the page, as the terminal cannot read them itself. */
function colors(box: HTMLElement) {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const of = (name: string) => {
    canvas.fillStyle = "#000";
    canvas.fillStyle = getComputedStyle(box).getPropertyValue(name).trim();
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  };
  return { background: of("--elevation-3"), foreground: of("--ink"), cursor: of("--ink"), cursorAccent: of("--elevation-3"), selectionBackground: of("--ion"), red: of("--destructive"), green: of("--success"), yellow: of("--warning"), blue: of("--ion-deep") };
}

/** What the keyboard of a phone does not have. The arrows differ while a program has the whole screen. */
const KEYS: [text: string, name: string, plain: string, whole?: string][] = [
  ["Esc", "Escape", "\x1b"], ["Tab", "Tab", "\t"], ["←", "Left", "\x1b[D", "\x1bOD"], ["↓", "Down", "\x1b[B", "\x1bOB"], ["↑", "Up", "\x1b[A", "\x1bOA"], ["→", "Right", "\x1b[C", "\x1bOC"],
  ["/", "Slash", "/"], ["|", "Pipe", "|"], ["-", "Minus", "-"], ["~", "Tilde", "~"],
];
/** What Ctrl makes of a letter. Others stay as they are. */
const withCtrl = (text: string) => {
  const code = text.length === 1 ? text.toUpperCase().charCodeAt(0) : 0;
  return code >= 64 && code < 96 ? String.fromCharCode(code - 64) : text;
};

/**
 * The keyboard of a phone does not say which key it was, only what is written afterwards. xterm looks for that after a moment, and loses a
 * letter if it was too early. So the change itself is taken here. Words that are put together stay with xterm.
 */
function takeFromKeyboard(t: Terminal) {
  const field = t.textarea!;
  let before = "";
  // xterm sends such a word, and what follows at once, a moment after its end.
  let word = false;
  t.attachCustomKeyEventHandler((e) => e.type !== "keydown" || e.keyCode !== 229 || word);
  field.addEventListener("compositionstart", () => (word = true));
  field.addEventListener("compositionend", () => setTimeout(() => (word = false)));
  field.addEventListener("beforeinput", () => (before = field.value));
  const taken = (e: Event) => {
    if (word || e.target !== field) return;
    // xterm would take some of them too.
    e.stopPropagation();
    const now = field.value;
    let same = 0;
    while (same < before.length && before[same] === now[same]) same++;
    const text = "\x7f".repeat([...before.slice(same)].length) + now.slice(same).replaceAll("\n", "\r");
    before = now;
    if (text) t.input(text);
  };
  // Before it reaches the field, where xterm listens.
  t.element!.addEventListener("input", taken, true);
}

/** The screen of a terminal. The program for it is loaded only when one is shown. */
export function TerminalView({ label, height = "fill", onReady, onInput, onSize }: TerminalViewProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const [failed, setFailed] = React.useState(false);
  const now = React.useRef({ onReady, onInput, onSize, touch: false });
  const touch = useTouch();
  const term = React.useRef<Terminal>(undefined);
  /** Pressed on the row of keys, it counts for the next letter. */
  const [ctrl, setCtrl] = React.useState(false);
  const input = (text: string) => {
    if (ctrl) setCtrl(false);
    onInput?.(ctrl ? withCtrl(text) : text);
  };
  now.current = { onReady, onInput: input, onSize, touch };
  React.useEffect(() => {
    let gone = false;
    let end: (() => void) | void;
    let t: Terminal | undefined;
    let watch: ResizeObserver | undefined;
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const paint = () => t && box.current && (t.options.theme = colors(box.current));
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      // A font that does not come may not keep the terminal from coming.
      await Promise.race([document.fonts?.load("13px 'JetBrains Mono Variable'").catch(() => {}), new Promise((ok) => setTimeout(ok, 2_000))]);
      if (gone || !box.current) return;
      t = new Terminal({ fontFamily: "'JetBrains Mono Variable', monospace", fontSize: 13, lineHeight: 1.2, scrollback: 10_000, cursorBlink: true, theme: colors(box.current), minimumContrastRatio: 4.5 });
      const fit: FitAddon = new FitAddon();
      t.loadAddon(fit);
      t.open(box.current);
      term.current = t;
      if (now.current.touch) takeFromKeyboard(t);
      t.onData((d) => now.current.onInput?.(d));
      let last = "";
      const size = () => {
        if (!box.current?.clientHeight || !box.current.clientWidth) return;
        fit.fit();
        const next = `${t!.cols} ${t!.rows}`;
        if (next !== last) now.current.onSize?.(t!.cols, t!.rows);
        last = next;
      };
      watch = new ResizeObserver(size);
      watch.observe(box.current);
      size();
      dark.addEventListener("change", paint);
      const one = t;
      end = now.current.onReady({ write: (d) => one.write(d), reset: () => one.reset(), resize: (c, r) => one.resize(c, r), focus: () => one.focus() });
    })().catch(() => gone || setFailed(true));
    return () => {
      gone = true;
      dark.removeEventListener("change", paint);
      watch?.disconnect();
      end?.();
      t?.dispose();
    };
  }, []);
  const key = "flex h-10 min-w-10 flex-1 items-center justify-center font-mono text-sm text-ink active:bg-ion aria-pressed:bg-ion";
  // The keyboard of the phone stays only as long as the terminal has the focus.
  const stay = (e: React.PointerEvent) => e.preventDefault();
  return (
    <div role="group" aria-label={label} data-slot="terminal" className={cn("flex flex-col bg-elevation-3", height === "fill" ? "min-h-0 flex-1" : "h-[60dvh] overflow-hidden rounded-[10px] border border-outline")}>
      <div className="min-h-0 flex-1 overflow-hidden p-2">{failed ? <p className="font-sans text-sm text-destructive">The terminal could not be loaded.</p> : <div ref={box} className="h-full" />}</div>
      {touch && onInput && !failed ? (
        <div role="toolbar" aria-label="Keys" onPointerDown={stay} onMouseDown={(e) => e.preventDefault()} className="flex shrink-0 overflow-x-auto border-t border-outline">
          <button type="button" tabIndex={-1} aria-pressed={ctrl} className={cn(key, "min-w-12")} onClick={() => setCtrl(!ctrl)}>
            Ctrl
          </button>
          {KEYS.map(([text, name, plain, whole]) => (
            <button key={name} type="button" tabIndex={-1} aria-label={name} className={key} onClick={() => input(whole && term.current?.modes.applicationCursorKeysMode ? whole : plain)}>
              {text}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
