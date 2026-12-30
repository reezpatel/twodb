import { useState } from "react";
import { Disclosure, JsonView, Markdown, Output, Stack, Step, Tabs, Text } from "../../src";
import { useToast } from "../parts/toasts";
import { agentLog } from "./mock";
import type { Did } from "./types";

function AgentLog({ working }: { working: boolean }) {
  return (
    <Stack gap="sm">
      <Disclosure label="The task">
        <Markdown>{agentLog.task}</Markdown>
      </Disclosure>
      <Disclosure label="Thoughts">
        <Markdown>{agentLog.thoughts}</Markdown>
      </Disclosure>
      {agentLog.calls.map((c, i) => (
        <Step key={c.name} kind="search" title={c.name} state={working && i ? "running" : "done"}>
          <Output label="Given">{JSON.stringify(c.given, null, 2)}</Output>
          {working && i ? null : <Output label="Result">{c.result}</Output>}
        </Step>
      ))}
      <Text type="caption">
        {agentLog.read.toLocaleString("en")} tokens read, {agentLog.wrote.toLocaleString("en")} written
      </Text>
    </Stack>
  );
}

/** What went into a step and what came out of it. */
export function Values({ did, path, agent }: { did: Did; path: string; agent: boolean }) {
  const toast = useToast();
  const tabs = [...(agent ? [{ value: "log", label: "What it did" }] : []), { value: "output", label: "Output" }, ...(did.input === undefined ? [] : [{ value: "input", label: "Input" }])];
  const [tab, setTab] = useState(tabs[0]!.value);
  const value = tab === "input" ? did.input : did.output;
  return (
    <Stack gap="md">
      <Tabs variant="underline" label="What to show" value={tab} onValueChange={setTab} items={tabs} />
      {tab === "log" ? (
        <AgentLog working={did.state === "running"} />
      ) : value === undefined ? (
        <Text type="body-muted">Nothing</Text>
      ) : (
        <JsonView key={tab} label={tab === "input" ? "Input" : "Output"} value={value} path={tab === "output" ? path : ""} height="limited" search={false} onPick={tab === "output" ? (p) => toast(`{{ ${p} }} was copied.`) : undefined} />
      )}
    </Stack>
  );
}

