import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@twodb/blocks";
import { artisanClient, type AgentInfo, type SkillInfo } from "../../lib/decode-client.js";
import { SkillView } from "../skills/SkillView.js";
import { SkillDialog } from "../skills/partials/SkillDialog.js";

const GROUPS: Array<{ mode: SkillInfo["scope"]["mode"]; label: string }> = [
  { mode: "global", label: "Global" },
  { mode: "agents", label: "Agents" },
  { mode: "spaces", label: "Spaces" },
  { mode: "types", label: "Agent types" },
];

/** Settings page for skills: the list (grouped by availability) on the left, the selected skill's editor on the right. */
export function SkillsSettingsView({ agents }: { agents: AgentInfo[] }) {
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setSkills(await artisanClient.listSkills());
    } catch {
      // offline
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const groups = GROUPS.map((g) => ({ ...g, list: skills.filter((s) => s.scope.mode === g.mode) })).filter((g) => g.list.length > 0);
  const selected = skills.find((s) => s.id === activeId) ?? null;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-56 shrink-0 flex-col border-r border-outline/50">
        <div className="flex shrink-0 items-center justify-between px-4 py-3">
          <span className="font-sans text-[13px] font-medium text-ink">Skills</span>
          <button
            type="button"
            aria-label="New skill"
            title="New skill"
            onClick={() => setCreating(true)}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-paper-grid hover:text-ink"
          >
            <Plus className="size-4" strokeWidth={1.5} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pb-3">
          {groups.map((g) => (
            <div key={g.mode} className="flex flex-col gap-0.5">
              <span className="px-2.5 pb-1 font-sans text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/50">{g.label}</span>
              {g.list.map((s) => (
                <div
                  key={s.id}
                  className={`group flex items-center rounded-[8px] pr-1 transition-colors ${activeId === s.id ? "bg-stone text-ink" : "text-muted-foreground hover:bg-paper-grid hover:text-ink"}`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveId(s.id)}
                    title={s.description || s.name}
                    className="flex min-w-0 flex-1 items-center py-[7px] pl-2.5 text-left font-sans text-[13px] font-light leading-none"
                  >
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${s.name}`}
                    title="Delete skill"
                    onClick={async () => {
                      if (!confirm(`Delete skill "${s.name}"?`)) return;
                      await artisanClient.deleteSkill(s.id);
                      if (activeId === s.id) setActiveId(null);
                      await refresh();
                    }}
                    className="rounded-sm p-1 opacity-0 transition-opacity hover:bg-stone hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ))}
          {groups.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-2 py-8 text-center">
              <p className="text-sm leading-relaxed text-ink-muted">No skills yet. Skills are reusable instructions agents load on demand.</p>
              <Button type="button" variant="secondary" size="sm" onClick={() => setCreating(true)}>
                New skill
              </Button>
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        {selected ? (
          <SkillView key={selected.id} skillId={selected.id} agents={agents} onChanged={refresh} />
        ) : (
          <p className="p-6 text-[13px] text-ink-muted">Select a skill to edit it, or create a new one.</p>
        )}
      </div>
      {creating ? (
        <SkillDialog
          agents={agents}
          onClose={() => setCreating(false)}
          onCreated={async (skill) => {
            setCreating(false);
            await refresh();
            setActiveId(skill.id);
          }}
        />
      ) : null}
    </div>
  );
}
