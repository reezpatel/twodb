import { Textarea, type TextareaProps } from "../form/textarea";

export interface JsonEditorProps extends Omit<TextareaProps, "value" | "defaultValue" | "onChange"> {
  value: unknown;
  /** Called with the parsed value on blur when the text is valid JSON. */
  onChange: (value: any) => void;
}

/** Textarea that edits a JSON value; commits on blur and flags invalid JSON via the native validity API. */
function JsonEditor({ value, onChange, font = "mono", ...props }: JsonEditorProps) {
  return (
    <Textarea
      font={font}
      spellCheck={false}
      defaultValue={JSON.stringify(value ?? null, null, 2)}
      key={JSON.stringify(value ?? null)}
      onBlur={(e) => {
        try {
          onChange(JSON.parse(e.target.value));
          e.target.setCustomValidity("");
        } catch {
          e.target.setCustomValidity("Invalid JSON");
          e.target.reportValidity();
        }
      }}
      {...props}
    />
  );
}

/** Read-only pretty-printed JSON. */
function JsonView({ value }: { value: unknown }) {
  return <pre className="rounded-lg bg-stone p-3 font-mono text-xs break-words whitespace-pre-wrap text-ink">{JSON.stringify(value ?? null, null, 2)}</pre>;
}

export { JsonEditor, JsonView };
