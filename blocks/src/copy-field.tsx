import * as React from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "./button";
import { cn } from "./utils";

export interface CopyFieldProps {
  /** What is copied. Several lines are kept. */
  value: string;
  label: string;
  /** `mono` for code, such as a command. */
  font?: "sans" | "mono";
}

/** Text to take along, such as a key or a link, with a button that copies it. */
function CopyField({ value, label, font = "sans" }: CopyFieldProps) {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      return; // not allowed; the text can still be selected
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div data-slot="copy-field" className="flex items-start gap-2 rounded-sm border border-outline bg-elevation-3 p-2">
      <pre aria-label={label} className={cn("min-w-0 flex-1 overflow-x-auto py-1 break-all whitespace-pre-wrap select-all", font === "mono" ? "typ-code" : "typ-body")}>
        {value}
      </pre>
      <Button type="button" size="sm" variant="secondary" onClick={copy}>
        {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

export { CopyField };
