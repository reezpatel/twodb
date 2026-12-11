import { Check } from "lucide-react";
import { ToggleChip } from "@twodb/blocks";
import type { SpaceInfo } from "../../../lib/decode-client.js";

/** Pick one or more spaces (at least one stays selected). Rendered as toggle chips. */
export function SpaceMultiSelect({
  spaces,
  value,
  onChange,
  disabled,
}: {
  spaces: SpaceInfo[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  // Keep ids that no longer resolve to a known space visible so they can be removed.
  const known = new Set(spaces.map((s) => s.id));
  const all = [...spaces, ...value.filter((id) => !known.has(id)).map((id) => ({ id, name: id }))];
  const toggle = (id: string) => {
    if (disabled) return;
    if (value.includes(id)) {
      if (value.length > 1) onChange(value.filter((x) => x !== id));
    } else onChange([...value, id]);
  };
  if (all.length === 0) return <span className="text-[12px] text-ink-muted">default</span>;
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {all.map((s) => {
        const on = value.includes(s.id);
        return (
          <ToggleChip key={s.id} active={on} disabled={disabled} onClick={() => toggle(s.id)}>
            {on ? <Check className="mr-1 inline size-3" /> : null}
            {s.name}
          </ToggleChip>
        );
      })}
    </div>
  );
}
