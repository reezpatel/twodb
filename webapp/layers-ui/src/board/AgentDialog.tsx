import { ProviderIcon } from "@twodb/agent-chat/ProviderIcon";
import { messageOf } from "@twodb/app-kit";
import { Alert, CheckRow, CheckRows, Field, FormDialog, ModelPicker, Select, SidebarTabs, Stack, Text, Textarea, type ModelGroup } from "@twodb/blocks";
import { useState } from "react";
import type { AgentChoice, AgentConfig, AgentSetup, BoardInfo } from "../api/layers.ts";
import { useAction, useHost, useRead } from "../parts/data.ts";

/** Stands for no model of its own. */
const USUAL = "usual";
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

  // Choosing none is a choice too, so it stands among the models.
  const efforts = ["off", "low", "medium", "high", "max"];
  const by = Map.groupBy(setup.models, (m) => m.id.split("/")[0]!);
  const models: ModelGroup[] = [
    { id: USUAL, label: "Usual", models: [{ id: USUAL, label: usual ?? "The usual model of your first account", efforts }] },
    ...[...by].map(([id, all]) => ({ id, label: id, icon: <ProviderIcon name={id} />, models: all.map((m) => ({ id: m.id, label: m.name, efforts: m.thinks ? efforts : [] })) })),
  ];
  // One that is gone is still what was chosen.
  if (value.model && !setup.models.some((m) => m.id === value.model)) models.push({ id: "gone", label: "Not there any more", models: [{ id: value.model, label: value.model, efforts }] });
  const effort = value.thinking?.toLowerCase() ?? "";

  /** What it has if it is not set up here: for a board that of all boards, else all of them. */
  const inherited = (all: AgentChoice[], key: "skills" | "servers" | "tools") => (level === "board" ? drafts.workspace[key] : null) ?? all.map((x) => x.id);
  /** How many it has, of all there are. */
  const count = (all: AgentChoice[], key: "skills" | "servers" | "tools") => `${all.filter((x) => (value[key] ?? inherited(all, key)).includes(x.id)).length}/${all.length}`;
  const list = (all: AgentChoice[], key: "skills" | "servers" | "tools", label: string) => {
    const usual = inherited(all, key);
    const chosen = value[key] ?? usual;
    // The same as it would have anyway is not kept, so what is added later counts too.
    return <Chosen label={label} all={all} chosen={chosen} set={(next) => set({ [key]: next.length === usual.length && next.every((x) => usual.includes(x)) ? null : next })} />;
  };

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
          { value: "skills", label: "Skills", badge: count(setup.skills, "skills") },
          { value: "servers", label: "MCP servers", badge: count(setup.servers, "servers") },
          { value: "tools", label: "Tools", badge: count(setup.tools, "tools") },
        ]}
      />
      {section === "general" ? (
        <>
          {setup.models.length ? (
            <Field label="Model">
              <ModelPicker label="Model" groups={models} value={value.model ?? USUAL} onChange={(m) => set({ model: m === USUAL ? null : m })} effort={effort} onEffortChange={(t) => set({ thinking: (t ? t[0]!.toUpperCase() + t.slice(1) : null) as AgentConfig["thinking"] })} />
            </Field>
          ) : (
            <Alert tone="warning">There are no models. Add an account in TwoRouter, in the hub.</Alert>
          )}
          <Field label="Instructions" hint={usual ? "Left empty, those for all boards count." : "What it should keep to, such as names, language or style."}>
          <Textarea aria-label="Instructions" height="content" minLines={4} maxLines={10} value={value.instructions ?? ""} onChange={(e) => set({ instructions: e.target.value || null })} />
        </Field>
        </>
      ) : section === "skills" ? (
        list(setup.skills, "skills", "Skills")
      ) : section === "servers" ? (
        list(setup.servers, "servers", "MCP servers")
      ) : (
        list(setup.tools, "tools", "Tools for the board")
      )}
      {section === "skills" || section === "servers" ? <Text variant="hint">They are made in the settings of Decode. There, choose “Layers” under Places for one that only this agent gets. Only MCP servers with an address work here.</Text> : null}
    </FormDialog>
  );
}

/** A tick for each one that it has. */
function Chosen({ label, all, chosen, set }: { label: string; all: AgentChoice[]; chosen: string[]; set: (v: string[]) => void }) {
  const known = new Set(all.map((x) => x.id));
  const rows = [...all, ...chosen.filter((id) => !known.has(id)).map((id) => ({ id, name: "Not there any more", about: "" }))];
  if (!rows.length) return <Text variant="muted">There are none.</Text>;
  return (
    <CheckRows label={label}>
      {rows.map((x) => (
        <CheckRow key={x.id} label={x.name} done={chosen.includes(x.id)} onDone={(on) => set(on ? [...chosen, x.id] : chosen.filter((id) => id !== x.id))} whole>
          <Stack>
            <Text>{x.name}</Text>
            {x.about ? <Text variant="caption">{x.about}</Text> : null}
          </Stack>
        </CheckRow>
      ))}
    </CheckRows>
  );
}
