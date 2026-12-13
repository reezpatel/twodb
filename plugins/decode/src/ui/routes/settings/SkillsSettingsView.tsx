import { useCallback, useEffect, useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { Button, IconButton, Sidebar, SidebarEmpty, type SidebarSectionData } from "@twodb/blocks";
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

  const groups = GROUPS.map((group) => ({ ...group, list: skills.filter((skill) => skill.scope.mode === group.mode) })).filter(
    (group) => group.list.length > 0,
  );
  const selected = skills.find((skill) => skill.id === activeId) ?? null;
  const sections: SidebarSectionData[] = groups.map((group) => ({
    id: group.mode,
    label: group.label,
    items: group.list.map((skill) => ({
      id: skill.id,
      label: skill.name,
      description: skill.description,
      rowProps: { title: skill.description || skill.name },
      active: activeId === skill.id,
      onSelect: () => setActiveId(skill.id),
      actions: (
        <IconButton
          label="Delete skill"
          size="sm"
          onClick={async () => {
            if (!confirm(`Delete skill "${skill.name}"?`)) return;
            await artisanClient.deleteSkill(skill.id);
            if (activeId === skill.id) setActiveId(null);
            await refresh();
          }}
        >
          <Trash2 />
        </IconButton>
      ),
    })),
  }));

  return (
    <div className="flex min-h-0 flex-1">
      <Sidebar
        title="Skills"
        actions={[{ label: "New skill", icon: <Plus />, onClick: () => setCreating(true) }]}
        sections={sections}
        activeId={activeId}
        className="w-56"
        defaultWidth={224}
        minWidth={224}
        maxWidth={224}
        resizable={false}
        contentClassName="gap-4"
        empty={
          <SidebarEmpty
            icon={<Sparkles />}
            title="No skills yet"
            description="Skills are reusable instructions agents load on demand."
            action={
              <Button size="sm" variant="secondary" onClick={() => setCreating(true)}>
                New skill
              </Button>
            }
          />
        }
      />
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
