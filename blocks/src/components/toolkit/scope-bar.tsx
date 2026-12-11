import { Button } from "../ui/button/button";
import { Select } from "../ui/select/select";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs/tabs";

export interface ScopeBarOption {
  id: string;
  name: string;
  enabled: number;
}

export interface ScopeBarProps {
  scopeType: "space" | "agent";
  onScopeType: (t: "space" | "agent") => void;
  options: ScopeBarOption[];
  scopeId: string | null;
  onScopeId: (id: string | null) => void;
  spaceCount: number;
  agentCount: number;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
}

/** Spaces | Agents tabs, the scope dropdown (with enabled-tool counts), Save / Discard. */
function ScopeBar(p: ScopeBarProps) {
  return (
    <div data-slot="scope-bar" className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <Tabs value={p.scopeType} onValueChange={(v) => p.onScopeType(v as "space" | "agent")}>
        <TabsList variant="default" size="sm">
          <TabsTrigger value="space">
            Spaces <span className="text-[10px] text-ink-muted">{p.spaceCount}</span>
          </TabsTrigger>
          <TabsTrigger value="agent">
            Agents <span className="text-[10px] text-ink-muted">{p.agentCount}</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="min-w-0 flex-1 sm:max-w-sm">
        <Select aria-label={p.scopeType === "space" ? "Space" : "Agent"} value={p.scopeId ?? ""} onChange={(e) => p.onScopeId(e.target.value || null)}>
          <option value="">{p.scopeType === "space" ? "Choose a space…" : "Choose an agent…"}</option>
          {p.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
              {o.enabled ? ` · ${o.enabled} enabled` : ""}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-center gap-2 sm:ml-auto">
        {p.dirty ? <span className="text-[12px] text-warning">Unsaved changes</span> : null}
        <Button size="sm" variant="ghost" disabled={!p.dirty || p.saving} onClick={p.onDiscard}>
          Discard
        </Button>
        <Button size="sm" disabled={!p.dirty || p.saving} onClick={p.onSave}>
          {p.saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}

export { ScopeBar };
