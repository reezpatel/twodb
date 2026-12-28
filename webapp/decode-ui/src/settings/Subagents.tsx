import { Field, Input, Label, Stack, Switch, Textarea } from "@twodb/blocks";
import { Bot } from "lucide-react";
import type { SubagentRow } from "../api/decode.ts";
import { useDecode } from "../parts/context.tsx";
import { Chosen, ScopeFields, type Scopes } from "./Scopes.tsx";
import { linesOf } from "../lib/pairs.ts";
import { goodName, ListPage, toName } from "./parts.tsx";

/** Names of those that are only for this sub-agent. */
const own = (all: readonly { name: string; scopes: Scopes }[], id: string) => all.filter((x) => x.scopes?.some((s) => s.kind === "subagent" && s.id === id)).map((x) => x.name);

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
      fresh={{ edited_at: 0, edited_by: me!.user, name: "", description: "", instructions: "", model: null, tools: null, enabled: true, scopes: null, skills: null, mcp_servers: null }}
      scoped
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
          <Chosen label="Skills" all={shared!.skills} value={a.skills} set={(skills) => set({ skills })} always={own(shared!.skills, a.id)} />
          <Chosen label="MCP servers" all={shared!.mcp_servers} value={a.mcp_servers} set={(mcp_servers) => set({ mcp_servers })} always={own(shared!.mcp_servers, a.id)} />
          <ScopeFields one="sub-agent" subagents={false} value={a.scopes} set={(scopes) => set({ scopes })} />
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
