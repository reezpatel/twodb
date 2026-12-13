import * as React from "react";
import { XTerminal, XTERMINAL_THEME, type Terminal, type TerminalHandle } from "../ui/terminal/terminal";

export interface TerminalLine {
  seq: number | string;
  stream: "stdout" | "stderr" | string;
  line: string;
}

const lineEnding = (line: string) => (line.endsWith("\n") || line.endsWith("\r") ? line : `${line}\n`);
const plainText = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");

/** Dispatch output uses the same xterm.js renderer as Decode's interactive terminal. */
function OutputTerminal({ text, running = false, ariaLabel, size = "lg" }: { text: string; running?: boolean; ariaLabel: string; size?: "sm" | "md" | "lg" }) {
  const terminalRef = React.useRef<Terminal | null>(null);
  const writtenRef = React.useRef("");
  const textRef = React.useRef(text);
  textRef.current = text;

  const sync = React.useCallback(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const previous = writtenRef.current;
    const next = textRef.current;
    const nearBottom = terminal.buffer.active.baseY - terminal.buffer.active.viewportY < 5;
    if (next.startsWith(previous)) {
      const append = next.slice(previous.length);
      if (append)
        terminal.write(append, () => {
          if (nearBottom) terminal.scrollToBottom();
        });
    } else {
      terminal.reset();
      if (next) terminal.write(next, () => terminal.scrollToBottom());
    }
    writtenRef.current = next;
  }, []);

  React.useEffect(() => {
    const terminal = terminalRef.current;
    if (terminal) terminal.options.cursorBlink = running;
    sync();
  }, [text, running, sync]);

  const onReady = React.useCallback(
    ({ terminal }: TerminalHandle) => {
      terminalRef.current = terminal;
      terminal.options.disableStdin = true;
      terminal.options.cursorBlink = running;
      terminal.options.cursorStyle = "block";
      terminal.options.cursorInactiveStyle = running ? "block" : "none";
      sync();
    },
    [running, sync],
  );

  return (
    <>
      <XTerminal
        size={size}
        aria-label={ariaLabel}
        data-slot="terminal-log"
        options={{ theme: XTERMINAL_THEME, scrollOnUserInput: false, cursorInactiveStyle: running ? "block" : "none" }}
        onReady={onReady}
      />
      <span className="sr-only" aria-live="polite" aria-label={ariaLabel}>
        {plainText(text) || "No terminal output."}
      </span>
    </>
  );
}

export interface TerminalLogProps {
  lines: TerminalLine[];
  running?: boolean;
  emptyText?: string;
  ariaLabel?: string;
}

/** Auto-scrolling xterm output pane; stderr is tinted. */
function TerminalLog({ lines, running, emptyText = "Waiting for output…", ariaLabel = "Output" }: TerminalLogProps) {
  const text = lines.length
    ? lines.map((line) => (line.stream === "stderr" ? `\x1b[31m${lineEnding(line.line)}\x1b[0m` : lineEnding(line.line))).join("")
    : emptyText;
  return <OutputTerminal text={text} running={running} ariaLabel={ariaLabel} />;
}

/** Buffered exec output: stdout + stderr blocks with exit/duration. */
function ExecOutput({ exitCode, durationMs, stdout, stderr }: { exitCode: number; durationMs: number; stdout?: string; stderr?: string }) {
  const output = [stdout ? lineEnding(stdout) : "", stderr ? `\x1b[31m${lineEnding(stderr)}\x1b[0m` : ""].join("");
  return (
    <div className="grid gap-2">
      <p className="text-[11px] text-ink-muted">
        exit {exitCode} · {durationMs}ms
      </p>
      <OutputTerminal text={output || "No output."} ariaLabel="Exec output" size="md" />
    </div>
  );
}

export { TerminalLog, ExecOutput };
