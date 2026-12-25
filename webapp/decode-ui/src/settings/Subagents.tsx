import { Field, Input, Label, Stack, Switch, Textarea } from "@twodb/blocks";
import { Bot } from "lucide-react";
import type { SubagentRow } from "../api/decode.ts";
import { useDecode } from "../parts/context.tsx";
import { goodName, linesOf, ListPage, toName } from "./parts.tsx";

export function SubagentsPage() {
  const { shared, me } = useDecode();
  return (
    <ListPage<SubagentRow>
      title="Sub-agents"
      one="sub-agent"
      about="Decode’s own agent can hand a task to one of these. It sees only the task, not the conversation."
      icon={<Bot />}
      items={shared!.subagents}
      describe={(a) => a.description}
      fresh={{ edited_at: 0, edited_by: me!.user, name: "", description: "", instructions: "", model: null, tools: null, enabled: true }}
      good={(a) => goodName(a.name) && !!a.description.trim() && !!a.instructions.trim()}
      toShared={(row) => ({ Subagent: { row } })}
      toId={(a) => ({ Subagent: { id: a.id } })}
      edit={(a, set) => (
        <>
          <Field label="Name" hint="Small letters, digits and -">
            <Input value={a.name} onChange={(e) => set({ name: toName(e.target.value) })} autoFocus />
          </Field>
          <Field label="When to use it" hint="The other agent chooses by this.">
            <Input value={a.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="Instructions">
            <Textarea rows={8} value={a.instructions} onChange={(e) => set({ instructions: e.target.value })} />
          </Field>
          <Field label="Model" hint="Empty: that of the agent which starts it.">
            <Input value={a.model ?? ""} onChange={(e) => set({ model: e.target.value.trim() || null })} />
          </Field>
          <Field label="Tools" hint="One in each line. Empty: all tools of the agent which starts it.">
            <Textarea rows={3} value={(a.tools ?? []).join("\n")} onChange={(e) => set({ tools: e.target.value ? e.target.value.split("\n") : null })} onBlur={() => set({ tools: a.tools && linesOf(a.tools.join("\n")) })} />
          </Field>
          <OnOff on={a.enabled} set={(enabled) => set({ enabled })} />
        </>
      )}
    />
  );
}
export function OnOff({ on, set }: { on: boolean; set: (on: boolean) => void }) {
  return (
    <Stack direction="row" gap="sm" align="center">
      <Switch id="on" checked={on} onCheckedChange={set} />
      <Label htmlFor="on">Agents can use it</Label>
    </Stack>
  );
}
