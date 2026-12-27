import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Field } from "../field";
import { cn } from "../utils";
import type { CodeLanguage, CodeOptions, Editor } from "./code-mirror";
import type { ExpressionSuggestion } from "./expression";
import { FieldName } from "./expression-field";

const codeVariants = cva("relative min-w-0 overflow-hidden rounded-sm border border-outline bg-paper has-[.cm-focused]:outline-2 has-[.cm-focused]:outline-offset-2 has-[.cm-focused]:outline-ion-deep", {
  variants: {
    height: {
      sm: "h-24",
      md: "h-56",
      lg: "h-96",
      /** As high as its text, up to a limit. */
      auto: "max-h-96 min-h-[38px] [&_.cm-editor]:max-h-96",
      /** All the room there is, in a column. */
      fill: "min-h-40 flex-1",
    },
    tone: { normal: "", error: "border-destructive has-[.cm-focused]:outline-destructive", readOnly: "bg-elevation-3" },
  },
  defaultVariants: { height: "md", tone: "normal" },
});

export interface CodeFieldProps extends Pick<VariantProps<typeof codeVariants>, "height"> {
  label: string;
  /** Only for screen readers. */
  labelHidden?: boolean;
  language: CodeLanguage;
  value: string;
  onChange?: (text: string) => void;
  /** Ctrl or Cmd with S. */
  onSave?: () => void;
  onBlur?: () => void;
  readOnly?: boolean;
  required?: boolean;
  error?: React.ReactNode;
  hint?: React.ReactNode;
  placeholder?: string;
  /** For `{{ .. }}` in JSON and plain text. */
  suggestions?: readonly ExpressionSuggestion[];
  /** At the right of the label. */
  action?: React.ReactNode;
}
export type { CodeLanguage };
const NONE: readonly ExpressionSuggestion[] = [];

/** Code with colors and line numbers. The editor comes later; until then there is the plain text. */
export function CodeField({ label, labelHidden, language, value, onChange, onSave, onBlur, readOnly = false, required, error, hint, placeholder, suggestions = NONE, action, height }: CodeFieldProps) {
  const id = React.useId();
  const box = React.useRef<HTMLDivElement>(null);
  const editor = React.useRef<Editor>(undefined);
  const [state, setState] = React.useState<"loading" | "there" | "failed">("loading");
  const options: CodeOptions = {
    language,
    readOnly: readOnly || !onChange,
    placeholder,
    suggestions,
    attributes: { "aria-label": label, "aria-describedby": `${id}-help`, "aria-invalid": String(!!error), ...(required ? { "aria-required": "true" } : {}), ...(readOnly ? { "aria-readonly": "true" } : {}) },
  };
  const now = React.useRef({ value, options, onChange, onSave });
  now.current = { value, options, onChange, onSave };
  React.useEffect(() => {
    let over = false;
    import("./code-mirror").then(
      ({ openEditor }) => {
        if (over) return;
        editor.current = openEditor(box.current!, now.current.value, now.current.options, {
          change: (text) => now.current.onChange?.(text),
          save: () => (now.current.onSave?.(), !!now.current.onSave),
        });
        setState("there");
      },
      () => over || setState("failed"),
    );
    return () => {
      over = true;
      editor.current?.view.destroy();
      editor.current = undefined;
    };
  }, []);
  React.useEffect(() => editor.current?.setText(value), [value]);
  React.useEffect(() => editor.current?.setOptions(options));

  const control = (
    <div
      ref={box}
      data-slot="code-field"
      className={cn(codeVariants({ height, tone: error ? "error" : options.readOnly ? "readOnly" : "normal" }))}
      onBlur={(e) => e.currentTarget.contains(e.relatedTarget) || onBlur?.()}
    >
      {state === "there" ? null : (
        // It can be used without the editor too, if that cannot be loaded.
        <textarea
          aria-label={label}
          readOnly={options.readOnly || state === "loading"}
          spellCheck={false}
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          className="block size-full min-h-9 resize-none bg-transparent py-2 pr-3 pl-10 font-mono text-xs leading-5 tracking-normal text-ink outline-none [field-sizing:content]"
        />
      )}
    </div>
  );
  const help = (
    <span id={`${id}-help`} className="sr-only">
      {options.readOnly ? "" : "Tab moves the text. Press Escape and then Tab to leave the field."}
    </span>
  );
  if (labelHidden) {
    return (
      <div className={cn("grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1", height === "fill" && "flex min-h-0 flex-col")}>
        {control}
        {help}
        {error ? <p role="alert" className="font-sans text-[13px] leading-5 text-destructive [overflow-wrap:anywhere]">{error}</p> : hint ? <div className="font-sans text-[13px] leading-5 text-ink-muted">{hint}</div> : null}
      </div>
    );
  }
  return (
    <Field label={<FieldName name={label} required={required} />} action={action} error={error} hint={hint} className={height === "fill" ? "min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] [&>div:last-child]:flex [&>div:last-child]:flex-col" : undefined}>
      {control}
      {help}
    </Field>
  );
}
