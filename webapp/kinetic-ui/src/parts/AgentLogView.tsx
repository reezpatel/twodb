import { Disclosure, LogNote, Markdown, Output, Stack, Step, Text } from "@twodb/blocks";

/** What the server keeps of an agent, as far as it is shown. */
interface Entry {
  n: number;
  item:
    | { type: "user"; parts: { type: string; text?: string }[] }
    | { type: "reply"; text?: string; thinking?: string; calls?: { id: string; name: string; input: string }[]; usage?: { input: number | null; output: number | null } }
    | { type: "result"; call: string; output: { text: string; failed?: boolean } }
    | { type: "summary" | "started" | "sleeping" | "cleared" | "plan" | "end"; end?: { type: string; error?: string; message?: string } };
}
const pretty = (json: string) => {
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
};
/** `mcp__github__create_issue` is "github: create issue". */
const nameOf = (tool: string) => tool.replace(/^mcp__(.+?)__/, "$1: ").replaceAll("_", " ");

/** Everything an agent did, as in Decode. */
export function AgentLogView({ entries, working }: { entries: unknown; working: boolean }) {
  const all = (Array.isArray(entries) ? entries : []) as Entry[];
  const results = new Map(all.flatMap((e) => (e.item.type === "result" ? [[e.item.call, e.item.output] as const] : [])));
  const [asked, wrote] = all.reduce(([a, b], e) => (e.item.type === "reply" ? [a + (e.item.usage?.input ?? 0), b + (e.item.usage?.output ?? 0)] : [a, b]), [0, 0]);
  if (!all.length) return <Text type="body-muted">{working ? "It begins." : "Nothing"}</Text>;
  return (
    <Stack gap="sm">
      {all.map(({ n, item }) => {
        if (item.type === "user")
          return (
            <Disclosure key={n} label={n === 1 ? "The task" : "A reminder"}>
              <Markdown>{item.parts.map((p) => p.text ?? "").join("\n")}</Markdown>
            </Disclosure>
          );
        if (item.type === "summary") return <LogNote key={n}>The conversation was shortened for the model.</LogNote>;
        if (item.type !== "reply") return null;
        return (
          <Stack key={n} gap="xs">
            {item.thinking?.trim() ? (
              <Disclosure label="Thoughts">
                <Markdown>{item.thinking}</Markdown>
              </Disclosure>
            ) : null}
            {item.text?.trim() ? <Markdown>{item.text}</Markdown> : null}
            {(item.calls ?? []).map((c) => {
              const r = results.get(c.id);
              return (
                <Step key={c.id} kind={c.name === "run_command" ? "execute" : c.name === "finish" ? "edit" : "other"} title={nameOf(c.name)} state={!r ? (working ? "running" : "failed") : r.failed ? "failed" : "done"}>
                  <Output label="Given">{pretty(c.input)}</Output>
                  {r ? <Output label="Result">{r.text}</Output> : null}
                </Step>
              );
            })}
          </Stack>
        );
      })}
      {asked + wrote ? (
        <Text type="caption">
          {asked.toLocaleString()} tokens read, {wrote.toLocaleString()} written
        </Text>
      ) : null}
    </Stack>
  );
}
