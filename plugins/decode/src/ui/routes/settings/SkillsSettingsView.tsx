import { useCallback, useEffect, useState } from "react";
import { Plus, Sparkles } from "lucide-react";
import { AgentGroup, IconButton, SidebarEmpty } from "@twodb/blocks";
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
          <IconButton label="New skill" onClick={() => setCreating(true)}>
            <Plus />
          </IconButton>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pb-3">
          {groups.map((g) => (
            <AgentGroup
              key={g.mode}
              heading={g.label}
              deleteLabel="Delete skill"
              agents={g.list.map((s) => ({ id: s.id, name: s.name, description: s.description, deletable: true }))}
              activeId={activeId}
              onOpen={setActiveId}
              onDelete={async (id) => {
                const s = skills.find((x) => x.id === id);
                if (!s || !confirm(`Delete skill "${s.name}"?`)) return;
                await artisanClient.deleteSkill(s.id);
                if (activeId === s.id) setActiveId(null);
                await refresh();
              }}
            />
          ))}
          {groups.length === 0 ? (
            <SidebarEmpty icon={<Sparkles />} title="No skills yet" description="Skills are reusable instructions agents load on demand." actionLabel="New skill" onAction={() => setCreating(true)} />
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
