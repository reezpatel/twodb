import { cva } from "class-variance-authority";
import * as React from "react";

export interface TerminalLine {
  seq: number | string;
  stream: "stdout" | "stderr" | string;
  line: string;
}

const lineVariants = cva("whitespace-pre-wrap break-words", { variants: { stream: { stdout: "text-ink", stderr: "text-destructive" } }, defaultVariants: { stream: "stdout" } });

export interface TerminalLogProps {
  lines: TerminalLine[];
  running?: boolean;
  emptyText?: string;
  ariaLabel?: string;
}

/** Auto-scrolling (when near the bottom) monospaced output pane; stderr is tinted. */
function TerminalLog({ lines, running, emptyText = "Waiting for output…", ariaLabel = "Output" }: TerminalLogProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  return (
    <div
      ref={ref}
      data-slot="terminal-log"
      aria-live="polite"
      aria-label={ariaLabel}
      className="h-[min(60vh,32rem)] overflow-auto rounded-lg border border-outline bg-stone p-3 font-mono text-[12px] leading-relaxed"
    >
      {lines.length === 0 ? <p className="text-ink-muted">{emptyText}</p> : lines.map((l) => (
        <div key={l.seq} className={lineVariants({ stream: l.stream === "stderr" ? "stderr" : "stdout" })}>
          {l.line}
        </div>
      ))}
      {running ? <span aria-hidden className="inline-block h-3.5 w-1.5 animate-pulse bg-ink align-middle" /> : null}
    </div>
  );
}

/** Buffered exec output: stdout + stderr blocks with exit/duration. */
function ExecOutput({ exitCode, durationMs, stdout, stderr }: { exitCode: number; durationMs: number; stdout?: string; stderr?: string }) {
  return (
    <div className="grid gap-2">
      <p className="text-[11px] text-ink-muted">
        exit {exitCode} · {durationMs}ms
      </p>
      {stdout ? <pre className="max-h-72 overflow-auto rounded-md border border-outline bg-stone p-3 font-mono text-[11px] leading-relaxed text-ink">{stdout}</pre> : null}
      {stderr ? <pre className="max-h-40 overflow-auto rounded-md border border-destructive/40 bg-stone p-3 font-mono text-[11px] leading-relaxed text-destructive">{stderr}</pre> : null}
    </div>
  );
}

export { TerminalLog, ExecOutput };
