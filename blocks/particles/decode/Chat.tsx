import { Bot, X } from "lucide-react";
import { useState } from "react";
import {
  AgentLog, AIComposer, Alert, AskCard, Button, ChatBubble, ComposerPlace, DiffView, Disclosure, EmptyState, IconButton, Input, LineCount, LogNote, Markdown, OptionList, Output, Spacer, Stack, Step, Text, WorkingLine,
  useLargeViewport,
} from "../../src";
import { open } from "../particle";
import { useMockCall } from "../parts/loaded";
import { useToast } from "../parts/toasts";
import type { ScreenProps } from "./index";
import { logs, longQuestions, questions } from "./mock";
import { agentOf, isGone, modelGroups } from "./show";
import { composerCommands, composerSources } from "./composer";
import type { Entry, Session } from "./types";

/** The conversation, and below it where one writes or answers. */
export function Chat({ of: s, state, dialog, go }: ScreenProps & { of: Session }) {
  const log = logs[s.id] ?? [];
  const lost = state === "offline" || isGone(s);
  const busy = s.status === "working" || s.status === "sleeping";
  return (
    <Stack grow fill>
      <AgentLog label="Conversation">
        {state === "loading" ? <Text variant="muted">Loading…</Text> : log.length ? log.map((e, i) => <EntryView key={i} of={e} onPlan={() => go({ panel: "info", item: null })} />) : <EmptyState title={`Works in ${s.folder}`} description={`With ${agentOf(s).name} on ${s.worker}`} />}
        {busy && !lost && state !== "loading" ? (
          <WorkingLine actions={s.status === "sleeping" ? <Button variant="link" size="xs">Go on now</Button> : null}>
            {s.status === "sleeping" ? `Sleeps. ${s.about}` : s.about}
          </WorkingLine>
        ) : null}
      </AgentLog>
      <ComposerPlace>
        {lost ? <Alert tone="warning">{s.worker} cannot be reached. This is what was seen last; it connects again by itself.</Alert> : null}
        {s.parent ? (
          <Stack direction="row" gap="sm" align="center">
            <Text variant="hint" grow>This is a sub-agent. Only the agent above writes to it.</Text>
            <Button variant="outlineDanger" size="sm">Stop</Button>
          </Stack>
        ) : s.status === "waiting" ? (
          <Ask all={state === "long" ? longQuestions : questions} start={state === "second" ? 1 : 0} />
        ) : (
          <Write of={s} busy={busy} lost={lost} state={state} picking={dialog === "model"} onPicking={(on) => go({ dialog: on ? "model" : null })} />
        )}
      </ComposerPlace>
    </Stack>
  );
}

function EntryView({ of: e, onPlan }: { of: Entry; onPlan: () => void }) {
  if (e.type === "user") return <ChatBubble side="mine" meta={e.from}>{e.text}</ChatBubble>;
  if (e.type === "text") return <Markdown>{e.text}</Markdown>;
  if (e.type === "thinking")
    return (
      <Disclosure label="Thoughts">
        <Text as="div" variant="muted">{e.text}</Text>
      </Disclosure>
    );
  if (e.type === "plan")
    return (
      <LogNote actions={<Button variant="link" size="xs" onClick={onPlan}>Show plan</Button>}>
        Plan updated, {e.done} of {e.of} done
      </LogNote>
    );
  if (e.type === "note")
    return (
      <LogNote tone={e.tone} actions={e.link ? <Button asChild variant="link" size="xs"><a href={e.link} target="_blank" rel="noreferrer">Open</a></Button> : null}>
        {e.text}
      </LogNote>
    );
  const { child, diff } = e;
  const sum = diff && { added: diff.lines.filter((l) => l.kind === "added").length, removed: diff.lines.filter((l) => l.kind === "removed").length };
  const inside = child || e.command || diff || e.steps || e.output;
  return (
    <Step kind={e.kind} state={e.state} title={e.title} defaultOpen={e.state === "failed"} meta={sum ? <LineCount {...sum} /> : child ? <Text as="span" variant="caption">Sub-agent</Text> : null}>
      {inside ? (
        <>
          {child ? (
            <Stack direction="row">
              <Button variant="secondary" size="sm" onClick={() => open(`/decode/s/${child}`)}>
                <Bot /> Open its chat
              </Button>
            </Stack>
          ) : null}
          {e.command ? <Output label="Command">{e.command}</Output> : null}
          {diff ? <DiffView {...diff} /> : null}
          {e.steps?.map((x) => (
            <Step key={x.title} kind={x.kind} state="done" title={x.title}>
              <Output label="Result">{x.output}</Output>
            </Step>
          ))}
          {e.output ? <Output label="Output">{e.output}</Output> : null}
        </>
      ) : undefined}
    </Step>
  );
}

const typed: Record<string, string> = { commands: "/", files: "Look at @crates/twodb-client/src/client.rs" };
const attached = [
  new File([new Uint8Array(182_000)], "sign-in-loop.png", { type: "image/png" }),
  new File([new Uint8Array(48_200)], "logcat.txt", { type: "text/plain" }),
];
function Write({ of: s, busy, lost, state, picking, onPicking }: { of: Session; busy: boolean; lost: boolean; state: string | null; picking: boolean; onPicking: (on: boolean) => void }) {
  const toast = useToast();
  const [queue, setQueue] = useState(s.queue ?? []);
  const send = useMockCall(() => toast("This is a mock, nothing was sent."));
  return (
    <Stack gap="sm">
      {queue.map((q) => (
        <Stack key={q} direction="row" gap="sm" align="center">
          <Text variant="caption">Waits</Text>
          <Text variant="muted" truncate grow>{q}</Text>
          <Button variant="link" size="xs" onClick={() => setQueue([])}>Send now</Button>
          <IconButton label="Remove this message" onClick={() => setQueue([])}>
            <X />
          </IconButton>
        </Stack>
      ))}
      <AIComposer
        label="Message"
        placeholder={busy ? "Write the next message. It waits until the agent is done" : "Write a message, / for commands, @ for files"}
        defaultValue={typed[state ?? ""] ?? ""}
        defaultFiles={state === "attached" ? attached : undefined}
        sources={composerSources}
        commands={composerCommands}
        modelGroups={modelGroups}
        defaultModel={s.model}
        defaultEffort={s.effort ?? ""}
        modelOpen={picking}
        onModelOpenChange={onPicking}
        canSend={!lost}
        status={lost ? "error" : busy || send.busy ? "streaming" : "ready"}
        onSubmit={send.run}
        onStop={() => toast("This is a mock, the agent was not stopped.")}
        tokenLimit={s.context?.size}
        usage={s.context ? { input: s.context.input, output: s.context.output, context: s.context.used, cost: s.context.cost } : undefined}
      />
    </Stack>
  );
}

interface Question {
  id: string;
  text: string;
  /** More than one answer. */
  multiple: boolean;
  /** Also something else than the options. */
  own: boolean;
  options: string[];
}
/** One question after the other. All answers are sent together at the end. */
function Ask({ all, start }: { all: Question[]; start: number }) {
  const [at, setAt] = useState(start);
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [own, setOwn] = useState<Record<string, string>>({});
  /** Went on without an answer. */
  const [tried, setTried] = useState(false);
  const large = useLargeViewport();
  const toast = useToast();
  const send = useMockCall(() => toast("This is a mock, nothing was sent."));
  const q = all[at]!;
  const now = chosen[q.id] ?? [];
  const text = own[q.id] ?? "";
  const last = at === all.length - 1;
  const answered = now.length > 0 || !!text.trim();
  const to = (next: number) => {
    setTried(false);
    setAt(next);
  };
  const next = () => (last ? send.run() : to(at + 1));
  const skip = () => {
    setChosen({ ...chosen, [q.id]: [] });
    setOwn({ ...own, [q.id]: "" });
    next();
  };
  return (
    <AskCard
      title={all.length > 1 ? `Question ${at + 1} of ${all.length}` : "The agent has a question"}
      onSubmit={() => (answered ? next() : setTried(true))}
      actions={
        <>
          {at ? <Button type="button" variant="secondary" disabled={send.busy} onClick={() => to(at - 1)}>Back</Button> : null}
          <Button type="submit" loading={send.busy}>{last ? "Answer" : "Next"}</Button>
          <Button type="button" variant="ghost" disabled={send.busy} title="The agent decides itself" onClick={skip}>Skip</Button>
          {large ? <Text variant="caption">When skipped, the agent decides itself.</Text> : null}
          <Spacer />
          <Button type="button" variant="outlineDanger">Stop</Button>
        </>
      }
    >
      <OptionList
        key={q.id}
        label={q.text}
        multiple={q.multiple}
        options={q.options.map((o) => ({ value: o, name: o }))}
        chosen={now}
        problem={tried && !answered ? "Choose an answer, or skip the question." : undefined}
        onChoose={(v) => {
          setChosen({ ...chosen, [q.id]: q.multiple ? (now.includes(v) ? now.filter((x) => x !== v) : [...now, v]) : [v] });
          if (!q.multiple) setOwn({ ...own, [q.id]: "" });
        }}
      >
        {q.own ? (
          <Input
            aria-label="Something else"
            placeholder="Something else"
            value={text}
            onChange={(e) => {
              setOwn({ ...own, [q.id]: e.target.value });
              if (!q.multiple) setChosen({ ...chosen, [q.id]: [] });
            }}
          />
        ) : null}
      </OptionList>
    </AskCard>
  );
}
