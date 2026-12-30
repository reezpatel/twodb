import { messageOf } from "@twodb/app-kit";
import { Alert, CheckRow, CheckRows, Field, FormDialog, Select, SidebarTabs, Stack, Text, Textarea, type SelectItems } from "@twodb/blocks";
import { useState } from "react";
import type { AgentChoice, AgentConfig, AgentSetup, BoardInfo } from "../api/layers.ts";
import { useAction, useHost, useRead } from "../parts/data.ts";

type Level = "workspace" | "board";
type Section = "general" | "skills" | "servers" | "tools";

/** The model, instructions, skills, MCP servers and tools of the agent: for all boards, or for one. */
export function AgentDialog({ board, onClose }: { board: BoardInfo; onClose: () => void }) {
  const read = useRead("agent", "layers.agent.get", { board: board.id });
  if (read.data) return <Form board={board} setup={read.data} onClose={onClose} />;
  return (
    <FormDialog open onOpenChange={onClose} title="The agent" submitLabel="Save" submitDisabled error={read.error && messageOf(read.error)} onSubmit={() => {}}>
      <Text variant="muted">Loading…</Text>
    </FormDialog>
  );
}

function Form({ board, setup, onClose }: { board: BoardInfo; setup: AgentSetup; onClose: () => void }) {
  const host = useHost();
  const [level, setLevel] = useState<Level>("workspace");
  const [section, setSection] = useState<Section>("general");
  const [drafts, setDrafts] = useState({ workspace: setup.workspace, board: setup.board });
  const value = drafts[level];
  const set = (change: Partial<AgentConfig>) => setDrafts((d) => ({ ...d, [level]: { ...d[level], ...change } }));
  const save = useAction(async () => {
    for (const of of ["workspace", "board"] as const)
      if (JSON.stringify(drafts[of]) !== JSON.stringify(setup[of])) await host.call("layers.agent.save", { board: of === "board" ? board.id : null, config: drafts[of] });
  }, ["agent"]);
  const usual = level === "board" ? "The same as for all boards" : undefined;

  const groups = new Map<string, AgentSetup["models"]>();
  for (const m of setup.models) groups.set(m.id.split("/")[0]!, [...(groups.get(m.id.split("/")[0]!) ?? []), m]);
  const models: SelectItems = [{ value: "", label: usual ?? "The usual model of your first account" }, ...[...groups].map(([label, all]) => ({ label, options: all.map((m) => ({ value: m.id, label: m.name, text: `${m.name} ${m.id}` })) }))];
  // One that is gone is still what was chosen.
  if (value.model && !setup.models.some((m) => m.id === value.model)) models.push({ value: value.model, label: `${value.model} (not there any more)` });

  /** How many it has, of all there are. */
  const count = (all: AgentChoice[], chosen: string[] | null) => `${chosen ? all.filter((x) => chosen.includes(x.id)).length : all.length}/${all.length}`;

  return (
    <FormDialog open onOpenChange={onClose} size="lg" title="The agent" description="It draws on your boards. What a board does not set, it takes from all boards." submitLabel="Save" busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Set up for">
        <Select aria-label="Set up for" value={level} onValueChange={(v) => setLevel(v as Level)} options={[{ value: "workspace", label: "All boards of the workspace" }, { value: "board", label: `Only “${board.name}”` }]} />
      </Field>
      <SidebarTabs
        label="Settings of the agent"
        value={section}
        onChange={(v) => setSection(v as Section)}
        tabs={[
          { value: "general", label: "General" },
          { value: "skills", label: "Skills", badge: count(setup.skills, value.skills) },
          { value: "servers", label: "MCP servers", badge: count(setup.servers, value.servers) },
          { value: "tools", label: "Tools", badge: count(setup.tools, value.tools) },
        ]}
      />
      {section === "general" ? (
        <>
        {setup.models.length ? (
          <Field label="Model">
            <Select aria-label="Model" searchable options={models} value={value.model ?? ""} onValueChange={(m) => set({ model: m || null })} />
          </Field>
        ) : (
          <Alert tone="warning">There are no models. Add an account in TwoRouter, in the hub.</Alert>
        )}
        <Field label="Thinking">
          <Select
            aria-label="Thinking"
            value={value.thinking ?? ""}
            onValueChange={(t) => set({ thinking: (t || null) as AgentConfig["thinking"] })}
            options={[{ value: "", label: usual ?? "Usual for the model" }, ...(["Off", "Low", "Medium", "High", "Max"] as const).map((t) => ({ value: t, label: t }))]}
          />
        </Field>
        <Field label="Instructions" hint={usual ? "Left empty, those for all boards count." : "What it should keep to, such as names, language or style."}>
          <Textarea aria-label="Instructions" height="content" minLines={3} maxLines={10} value={value.instructions ?? ""} onChange={(e) => set({ instructions: e.target.value || null })} />
        </Field>
        </>
      ) : section === "skills" ? (
        <Chosen key={`skills ${level}`} label="Skills" all={setup.skills} usual={usual ?? "All that count for Layers"} value={value.skills} set={(skills) => set({ skills })} />
      ) : section === "servers" ? (
        <Chosen key={`servers ${level}`} label="MCP servers" all={setup.servers} usual={usual ?? "All that count for Layers"} value={value.servers} set={(servers) => set({ servers })} />
      ) : (
        <Chosen key={`tools ${level}`} label="Tools for the board" all={setup.tools} usual={usual ?? "All"} value={value.tools} set={(tools) => set({ tools })} />
      )}
      {section === "skills" || section === "servers" ? <Text variant="hint">They are made in the settings of Decode. There, choose “Layers” under Places for one that only this agent gets. Only MCP servers with an address work here.</Text> : null}
    </FormDialog>
  );
}

/** The usual ones, or only those that are ticked. */
function Chosen({ label, all, usual, value, set }: { label: string; all: AgentChoice[]; usual: string; value: string[] | null; set: (v: string[] | null) => void }) {
  const known = new Set(all.map((x) => x.id));
  const rows = [...all, ...(value ?? []).filter((id) => !known.has(id)).map((id) => ({ id, name: "Not there any more", about: "" }))];
  return (
    <Stack gap="sm">
      <Select aria-label={label} value={value ? "some" : "usual"} onValueChange={(v) => set(v === "usual" ? null : all.map((x) => x.id))} options={[{ value: "usual", label: usual }, { value: "some", label: "Only these" }]} />
      {value ? (
        rows.length ? (
          <CheckRows label={label}>
            {rows.map((x) => (
              <CheckRow key={x.id} label={x.name} done={value.includes(x.id)} onDone={(on) => set(on ? [...value, x.id] : value.filter((id) => id !== x.id))} whole>
                <Stack>
                  <Text>{x.name}</Text>
                  {x.about ? <Text variant="caption">{x.about}</Text> : null}
                </Stack>
              </CheckRow>
            ))}
          </CheckRows>
        ) : (
          <Text variant="muted">There are none.</Text>
        )
      ) : null}
    </Stack>
  );
}
