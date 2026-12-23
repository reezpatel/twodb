import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Terminal, FitAddon, ClipboardAddon, WebFontsAddon, WebLinksAddon } from "./xterm-runtime";
import type { ITheme, ITerminalInitOnlyOptions, ITerminalOptions } from "@xterm/xterm";
import { cn } from "../../../lib/utils";

const terminalVariants = cva("min-h-0 min-w-0 overflow-hidden rounded-lg border border-outline bg-[#1a1815] p-2", {
  variants: {
    size: {
      sm: "h-48",
      md: "h-64",
      lg: "h-[min(60vh,32rem)]",
      fill: "h-full",
    },
  },
  defaultVariants: { size: "fill" },
});

export interface TerminalHandle {
  terminal: Terminal;
  fit: () => void;
}

export interface XTerminalProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "onReady">, VariantProps<typeof terminalVariants> {
  /** xterm's presentation and behavior options. Managed by React when they change. */
  options?: ITerminalOptions & ITerminalInitOnlyOptions;
  onReady?: (handle: TerminalHandle) => void;
  /** Reports xterm's dimensions after fitting, for PTY resize messages. */
  onResize?: (dimensions: { cols: number; rows: number }) => void;
}

const DEFAULT_OPTIONS: ITerminalOptions & ITerminalInitOnlyOptions = {
  convertEol: true,
  fontSize: 13,
  fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', monospace",
  cursorBlink: false,
  allowProposedApi: true,
  scrollback: 5000,
};

/** Same terminal palette used by Decode, exported for hosts that extend xterm. */
export const XTERMINAL_THEME: ITheme = {
  background: "#1a1815",
  foreground: "#e8e4da",
  cursor: "#a9c1e8",
  cursorAccent: "#1a1815",
  selectionBackground: "#4f63ad55",
};

/** Shared xterm.js renderer. Hosts own their transport; Blocks owns terminal lifecycle and fitting. */
export function XTerminal({ options, onReady, onResize, size, className, ...props }: XTerminalProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const terminalRef = React.useRef<Terminal | null>(null);
  const readyRef = React.useRef(onReady);
  const resizeRef = React.useRef(onResize);
  readyRef.current = onReady;
  resizeRef.current = onResize;

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let observer: ResizeObserver | undefined;
    const terminal = new Terminal({ ...DEFAULT_OPTIONS, ...options });
    const fitAddon = new FitAddon();
    const webFonts = new WebFontsAddon(false);
    terminal.loadAddon(fitAddon);
    terminal.loadAddon(new ClipboardAddon());
    terminal.loadAddon(
      new WebLinksAddon((_event: MouseEvent, uri: string) => {
        try {
          const url = new URL(uri);
          if (url.protocol === "http:" || url.protocol === "https:") window.open(url.href, "_blank", "noopener,noreferrer");
        } catch {
          // Ignore malformed link text instead of interrupting terminal input.
        }
      }),
    );
    terminal.loadAddon(webFonts);

    void webFonts
      .loadFonts(["JetBrains Mono Variable"])
      .catch(() => {
        // A failed font request must not leave the terminal unusable.
        terminal.options.fontFamily = "monospace";
      })
      .then(() => {
        if (disposed) return;
        terminal.open(container);
        terminalRef.current = terminal;

        const fit = () => {
          try {
            fitAddon.fit();
            if (terminal.cols && terminal.rows) resizeRef.current?.({ cols: terminal.cols, rows: terminal.rows });
          } catch {
            // A hidden or detached container has no measurable dimensions.
          }
        };
        fit();
        observer = new ResizeObserver(fit);
        observer.observe(container);
        readyRef.current?.({ terminal, fit });
      });

    return () => {
      disposed = true;
      observer?.disconnect();
      terminalRef.current = null;
      terminal.dispose();
    };
  }, []);

  React.useEffect(() => {
    if (options && terminalRef.current) terminalRef.current.options = options;
  }, [options]);

  return <div ref={containerRef} data-slot="xterminal" className={cn(terminalVariants({ size }), className)} {...props} />;
}

export { terminalVariants };
export type { Terminal, ITheme, ITerminalOptions };
