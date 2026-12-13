import { Check, Copy } from "lucide-react";
import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";

/** Readable, copyable shell command. */
function CommandBlock({ command, copyLabel = "Copy command" }: { command: string; copyLabel?: string }) {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div data-slot="command-block" className="grid gap-2 rounded-lg border border-outline bg-stone p-3">
      <pre className="overflow-x-auto font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all text-ink">{command}</pre>
      <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => void copy()}>
        {copied ? <Check /> : <Copy />}
        {copied ? "Copied" : copyLabel}
      </Button>
    </div>
  );
}

export { CommandBlock };
