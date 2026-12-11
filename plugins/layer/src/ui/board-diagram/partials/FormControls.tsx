import { Input, Select } from "@twodb/blocks";

/** Text input that commits on blur / Enter (so typing is not one undo step per keystroke). */
export function CommitInput(props: { value: string; onCommit(v: string): void; placeholder?: string; type?: string }) {
  return (
    <Input
      key={props.value}
      size="sm"
      type={props.type ?? "text"}
      defaultValue={props.value}
      placeholder={props.placeholder}
      onBlur={(e) => e.currentTarget.value !== props.value && props.onCommit(e.currentTarget.value)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

export function OptionSelect(props: { value: string; options: [string, string][]; onChange(v: string): void }) {
  return (
    <Select size="sm" value={props.value} onChange={(e) => props.onChange(e.target.value)}>
      {props.options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </Select>
  );
}
