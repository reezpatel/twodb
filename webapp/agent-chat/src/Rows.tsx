import { Button, ChatBubble, DiffView, Disclosure, LineCount, LogNote, Markdown, Output, Stack, Step, Text, type StepKind } from "@twodb/blocks";
import { memo, useMemo, type ReactNode } from "react";
import type { PromptPart, ToolCall } from "./api/worker.ts";
import { answerText, commandIn, countOf, diffLines, groupTitle, plainOutput, written, type Group, type Row, type RowOf } from "./lib/index.ts";
import { STATUS } from "./words.ts";

export interface RowActions {
  /** Opens the chat of a sub-agent. */
  onChat?: (id: string) => void;
  /** Shows a file. */
  onFile?: (path: string) => void;
  /** Shows the plan. */
  onPlan?: () => void;
  openPage: (address: string) => void;
}

/** The text of a message, as it was written. */
export function PromptText({ parts }: { parts: readonly PromptPart[] }) {
  return parts.map((p, i) => {
    if (p.type === "text") return p.text;
    const text = p.type === "diff" ? "@diff" : p.type === "upload" ? p.name : written(p.path) + (p.lines ? `:${p.lines[0]}-${p.lines[1]}` : "");
    return (
      <Text key={i} as="span" variant="mono">
        {text}
      </Text>
    );
  });
}

/** One entry. It is drawn again only when it has changed. */
export const RowView = memo(function RowView({ row, actions }: { row: Row; actions: RowActions }): ReactNode {
  switch (row.type) {
    case "user":
      return (
        <ChatBubble side="mine" meta={row.from.from === "poke" ? "From a poke" : row.from.from === "parent" ? "From the agent above" : undefined}>
          <PromptText parts={row.parts} />
        </ChatBubble>
      );
    case "text":
      return <Markdown>{row.text}</Markdown>;
    case "thinking":
      return row.text.trim() ? (
        <Disclosure label={row.live ? "Thinking…" : "Thoughts"}>
          <Text variant="muted" as="div">
            <Markdown>{row.text}</Markdown>
          </Text>
        </Disclosure>
      ) : null;
    case "tool":
      return <ToolRow row={row} actions={actions} />;
    case "question":
      return row.over ? <Question row={row} /> : null;
    case "child":
      return <ChildStep title={row.title} onOpen={actions.onChat && (() => actions.onChat!(row.session))} />;
    case "shortened":
      return <LogNote>The conversation was shortened for the model. Everything can still be read here.</LogNote>;
    case "plan":
      return (
        <LogNote
          actions={
            actions.onPlan ? (
              <Button variant="link" size="xs" onClick={actions.onPlan}>
                Show plan
              </Button>
            ) : undefined
          }
        >
          Plan updated, {row.done} of {row.of} done
        </LogNote>
      );
    case "note":
      return <LogNote tone={row.warning ? "warning" : "normal"}>{row.text}</LogNote>;
    case "pull_request":
      return (
        <LogNote
          actions={
            <Button variant="link" size="xs" onClick={() => actions.openPage(row.url)}>
              Open
            </Button>
          }
        >
          {row.linked ? "Pull request" : "Pull request removed"}: {row.url}
        </LogNote>
      );
    case "end":
      return row.status === "done" ? null : (
        <LogNote tone={row.status === "failed" ? "danger" : "normal"}>
          {STATUS[row.status] ?? row.status}
          {row.why ? `: ${row.why}` : ""}
        </LogNote>
      );
  }
});

function ChildStep({ title, onOpen }: { title: string; onOpen?: () => void }) {
  return (
    <Step
      kind="agent"
      state="done"
      title={title}
      meta={
        onOpen ? (
          <Button variant="link" size="xs" onClick={onOpen}>
            Open
          </Button>
        ) : undefined
      }
    />
  );
}

const KINDS: Record<string, StepKind> = { read: "read", edit: "edit", delete: "delete", move: "move", search: "search", execute: "execute", think: "think", fetch: "fetch" };

function ToolRow({ row, actions }: { row: RowOf<"tool">; actions: RowActions }) {
  const { call, output, child } = row;
  const diffs = useMemo(() => call.content.filter((c) => c.type === "diff").map((d) => ({ path: d.path, lines: diffLines(d.before, d.after) })), [call]);
  const sum = countOf(diffs.flatMap((d) => d.lines));
  const command = commandIn(call);
  const rest = call.content.filter((c) => c.type !== "diff");
  const other = !command && !diffs.length ? inputText(call) : undefined;
  const more = command || diffs.length || rest.length || output || other;
  return (
    <Step
      kind={child ? "agent" : (KINDS[call.kind] ?? "other")}
      state={call.state}
      title={child?.title ?? call.title}
      meta={
        child && actions.onChat ? (
          <Text as="span" variant="caption">Sub-agent</Text>
        ) : diffs.length ? (
          <LineCount {...sum} />
        ) : undefined
      }
    >
      {more || child ? (
        <>
          {child && actions.onChat ? (
            <Stack direction="row">
              <Button variant="secondary" size="sm" onClick={() => actions.onChat!(child.session)}>
                Open its chat
              </Button>
            </Stack>
          ) : null}
          {command ? <Output label="Command">{command}</Output> : null}
          {other ? <Output label="Input" tone="muted">{other}</Output> : null}
          {diffs.map((d, i) => (
            <DiffView
              key={i}
              name={d.path}
              lines={d.lines}
              actions={
                actions.onFile ? (
                  <Button variant="link" size="xs" onClick={() => actions.onFile!(d.path)}>
                    Show
                  </Button>
                ) : undefined
              }
            />
          ))}
          {output ? (
            <Output label="Output so far" follow>
              {plainOutput(output)}
            </Output>
          ) : null}
          {rest.map((c, i) =>
            c.type === "text" ? c.text.trim() ? <Output key={i} label="Result">{plainOutput(c.text)}</Output> : null : c.type === "image" && PICTURES.includes(c.kind) ? <img key={i} src={`data:${c.kind};base64,${c.data}`} alt="Picture from the tool" /> : null,
          )}
        </>
      ) : undefined}
    </Step>
  );
}
/** SVG is left out, as it can load other things. */
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
function inputText(call: ToolCall): string | undefined {
  if (call.input === null || call.input === undefined) return undefined;
  const text = JSON.stringify(call.input, null, 2);
  return text === "{}" ? undefined : text.length > 20_000 ? `${text.slice(0, 20_000)}\n…` : text;
}

export const GroupRow = memo(
  function GroupRow({ group, actions }: { group: Group; actions: RowActions }) {
    return (
      <Step kind={KINDS[group.tools[0]!.call.kind] ?? "other"} state="done" title={groupTitle(group)}>
        {group.tools.map((t) => (
          <ToolRow key={t.key} row={t} actions={actions} />
        ))}
      </Step>
    );
  },
  (a, b) => a.actions === b.actions && a.group.key === b.group.key && a.group.tools.length === b.group.tools.length && a.group.tools.at(-1) === b.group.tools.at(-1),
);

/** A question that is over, with what was answered. */
function Question({ row }: { row: RowOf<"question"> }) {
  const { card, answered } = row;
  return (
    <ChatBubble side="mine" meta={!answered ? "Not answered" : answered.by ? `Answered by ${answered.by}` : "Answered"}>
      {card.fields.length === 0
        ? card.text
        : card.fields.map((f) => (
            <Stack key={f.id} gap="xs">
              <Text type="body-bold">{f.text || card.text}</Text>
              <Text>{answered ? (answerText(f, answered.answers) ?? "Skipped") : "–"}</Text>
            </Stack>
          ))}
    </ChatBubble>
  );
}
