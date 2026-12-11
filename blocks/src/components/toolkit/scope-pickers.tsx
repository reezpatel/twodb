import { ToggleChip, ToggleChipGroup } from "../ui/toggle-chip/toggle-chip";
import type { ScopeValue } from "./toolkit-types";

export interface ScopePickerProps {
  spaces: { id: string; name: string }[];
  value: ScopeValue;
  onChange: (scope: ScopeValue) => void;
  disabled?: boolean;
}

/** "All spaces" or a multi-select of specific spaces. */
function ScopePicker({ spaces, value, onChange, disabled }: ScopePickerProps) {
  const known = new Set(spaces.map((s) => s.id));
  const options = [...spaces, ...value.ids.filter((id) => !known.has(id)).map((id) => ({ id, name: id }))].map((s) => ({ id: s.id, label: s.name }));
  return (
    <ToggleChipGroup
      allLabel="All spaces"
      options={options}
      value={value.all ? [] : value.ids}
      disabled={disabled}
      onChange={(ids) => onChange(ids.length === 0 ? { all: true, ids: [] } : { all: false, ids })}
    />
  );
}

export interface AgentAccessPickerProps {
  agents: { id: string; name: string; type?: string; description?: string | null }[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}

/** Empty selection = ALL agents; otherwise only the selected ones may use the tools. */
function AgentAccessPicker({ agents, value, onChange, disabled }: AgentAccessPickerProps) {
  const list = Array.isArray(agents) ? agents : [];
  const known = new Set(list.map((a) => a.id));
  const options = [...list, ...value.filter((id) => !known.has(id)).map((id) => ({ id, name: id, type: "unknown", description: null }))].map((a) => ({
    id: a.id,
    label: a.name,
    title: a.description ?? a.type,
  }));
  return (
    <div className="flex flex-col gap-1.5">
      <ToggleChipGroup allLabel="All agents" separator="or only" options={options} value={value} disabled={disabled} onChange={onChange} />
      <p className="text-[11px] text-ink-muted">
        {value.length === 0 ? "Every agent sees these tools (default)." : `Only ${value.length} selected agent${value.length === 1 ? "" : "s"} can list/call these tools.`}
      </p>
    </div>
  );
}

export { ScopePicker, AgentAccessPicker, ToggleChip };
