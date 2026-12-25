import * as React from "react";
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";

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

/** The screen of a terminal. The program for it is loaded only when one is shown. */
export function TerminalView({ label, onReady, onInput, onSize }: TerminalViewProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const [failed, setFailed] = React.useState(false);
  const now = React.useRef({ onReady, onInput, onSize });
  now.current = { onReady, onInput, onSize };
  React.useEffect(() => {
    let gone = false;
    let end: (() => void) | void;
    let t: Terminal | undefined;
    let watch: ResizeObserver | undefined;
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const paint = () => t && box.current && (t.options.theme = colors(box.current));
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      await document.fonts?.load("13px 'JetBrains Mono Variable'").catch(() => {});
      if (gone || !box.current) return;
      t = new Terminal({ fontFamily: "'JetBrains Mono Variable', monospace", fontSize: 13, lineHeight: 1.2, scrollback: 10_000, cursorBlink: true, theme: colors(box.current), minimumContrastRatio: 4.5 });
      const fit: FitAddon = new FitAddon();
      t.loadAddon(fit);
      t.open(box.current);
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
      const term = t;
      end = now.current.onReady({ write: (d) => term.write(d), reset: () => term.reset(), resize: (c, r) => term.resize(c, r), focus: () => term.focus() });
    })().catch(() => gone || setFailed(true));
    return () => {
      gone = true;
      dark.removeEventListener("change", paint);
      watch?.disconnect();
      end?.();
      t?.dispose();
    };
  }, []);
  return (
    <div role="group" aria-label={label} data-slot="terminal" className="min-h-0 flex-1 overflow-hidden bg-elevation-3 p-2">
      {failed ? <p className="font-sans text-sm text-destructive">The terminal could not be loaded.</p> : <div ref={box} className="h-full" />}
    </div>
  );
}
