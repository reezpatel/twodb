import { useState } from "react";
import {
  AskCard,
  Badge,
  BrandIcon,
  Button,
  ChatBubble,
  DiffView,
  Disclosure,
  Input,
  LineCount,
  LogNote,
  Markdown,
  OptionList,
  Output,
  PlanSteps,
  Spacer,
  StateDot,
  Step,
  Text,
  useLargeViewport,
  type BadgeTone,
  type ModelGroup,
  type StateDotProps,
} from "../../src";
import type { AgentStatus, AnswerEntry, LogEntry, QuestionCard } from "./types";

export const MODEL_GROUPS: ModelGroup[] = [
  {
    id: "anthropic",
    label: "Anthropic",
    icon: <BrandIcon brand="claude" colored />,
    models: [
      { id: "anthropic/claude-sonnet-4-6", label: "Claude Sonnet 4.6", context: "200K", thinks: true, efforts: ["off", "low", "medium", "high", "max"] },
      { id: "anthropic/claude-opus-4-6", label: "Claude Opus 4.6", context: "200K", thinks: true, efforts: ["low", "medium", "high", "max"] },
      { id: "anthropic/claude-haiku-4-5", label: "Claude Haiku 4.5", context: "200K", thinks: false },
    ],
  },
  {
    id: "openai",
    label: "OpenAI",
    icon: <BrandIcon brand="openai" colored />,
    models: [
      { id: "openai/gpt-5.4", label: "GPT-5.4", context: "400K", thinks: true, efforts: ["off", "low", "medium", "high"] },
      { id: "openai/gpt-5.4-mini", label: "GPT-5.4 mini", context: "400K", thinks: true, efforts: ["off", "low", "medium", "high"] },
    ],
  },
  {
    id: "google",
    label: "Google",
    icon: <BrandIcon brand="gemini" colored />,
    models: [
      { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro", context: "1M", thinks: true, efforts: ["low", "medium", "high"] },
      { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", context: "1M", thinks: true, efforts: ["off", "low", "medium"] },
    ],
  },
];

export function modelLabel(id: string): string {
  for (const g of MODEL_GROUPS) {
    const found = g.models.find((m) => m.id === id);
    if (found) return found.label ?? found.id;
  }
  return id || "Default model";
}

export function statusMeta(status: AgentStatus): { dot: StateDotProps["state"]; label: string; tone: BadgeTone } {
  switch (status) {
    case "working":
      return { dot: "working", label: "Working", tone: "info" };
    case "waiting":
      return { dot: "input", label: "Needs input", tone: "warning" };
    case "sleeping":
      return { dot: "sleeping", label: "Sleeping", tone: "neutral" };
    case "done":
      return { dot: "done", label: "Done", tone: "success" };
    case "failed":
      return { dot: "failed", label: "Failed", tone: "danger" };
    case "stopped":
      return { dot: "stopped", label: "Stopped", tone: "neutral" };
    default:
      return { dot: "new", label: "Starting", tone: "neutral" };
  }
}

export function StatusBadge({ status }: { status: AgentStatus }) {
  const { dot, label, tone } = statusMeta(status);
  return (
    <Badge size="sm" tone={tone} icon={<StateDot state={dot} label={label} />}>
      {label}
    </Badge>
  );
}

export function LogEntries({ entries }: { entries: readonly LogEntry[] }) {
  return (
    <>
      {entries.map((e, i) => {
        if (e.type === "user") {
          return (
            <ChatBubble key={i} side="mine" meta={e.from}>
              {e.text}
            </ChatBubble>
          );
        }
        if (e.type === "text") return <Markdown key={i}>{e.text}</Markdown>;
        if (e.type === "thinking") {
          return (
            <Disclosure key={i} label="Thoughts">
              <Text as="div" type="body-muted">
                {e.text}
              </Text>
            </Disclosure>
          );
        }
        if (e.type === "plan") {
          const done = e.steps.filter((s) => s.state === "completed").length;
          return (
            <Disclosure key={i} label={`Plan · ${done} of ${e.steps.length} done`} defaultOpen={done < e.steps.length}>
              <PlanSteps steps={e.steps} />
            </Disclosure>
          );
        }
        if (e.type === "note") {
          return (
            <LogNote key={i} tone={e.tone ?? "normal"}>
              {e.text}
            </LogNote>
          );
        }
        const sum = e.diff
          ? {
              added: e.diff.lines.filter((l) => l.kind === "added").length,
              removed: e.diff.lines.filter((l) => l.kind === "removed").length,
            }
          : undefined;
        const hasBody = !!(e.command || e.diff || e.output);
        return (
          <Step
            key={i}
            kind={e.kind}
            state={e.state}
            title={e.title}
            defaultOpen={e.state === "failed" || !!e.diff}
            meta={sum ? <LineCount {...sum} /> : e.meta ? <Text as="span" type="caption">{e.meta}</Text> : null}
          >
            {hasBody ? (
              <>
                {e.command ? <Output label="Command">{e.command}</Output> : null}
                {e.diff ? <DiffView {...e.diff} /> : null}
                {e.output ? <Output label="Output">{e.output}</Output> : null}
              </>
            ) : undefined}
          </Step>
        );
      })}
    </>
  );
}

/** Multi-question or complex question card shown in place of the composer. */
export function AskForm({
  card,
  onSubmit,
  onStop,
}: {
  card: QuestionCard;
  onSubmit: (answers: AnswerEntry[]) => void;
  onStop?: () => void;
}) {
  const [at, setAt] = useState(0);
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [own, setOwn] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const large = useLargeViewport();

  const field = card.fields[at]!;
  const now = chosen[field.id] ?? [];
  const text = own[field.id] ?? "";
  const last = at === card.fields.length - 1;
  const answered = now.length > 0 || !!text.trim();

  const buildAnswers = (override?: { id: string; chosen: string[]; own: string }): AnswerEntry[] =>
    card.fields.map((f) => {
      if (override && override.id === f.id) return { field: f.id, chosen: override.chosen, own: override.own };
      return { field: f.id, chosen: chosen[f.id] ?? [], own: (own[f.id] ?? "").trim() };
    });

  const advance = () => {
    if (last) onSubmit(buildAnswers());
    else {
      setTried(false);
      setAt(at + 1);
    }
  };

  const skip = () => {
    setChosen((c) => ({ ...c, [field.id]: [] }));
    setOwn((o) => ({ ...o, [field.id]: "" }));
    if (last) onSubmit(buildAnswers({ id: field.id, chosen: [], own: "" }));
    else {
      setTried(false);
      setAt(at + 1);
    }
  };

  return (
    <AskCard
      title={card.fields.length > 1 ? `Question ${at + 1} of ${card.fields.length}` : card.text}
      onSubmit={() => (answered ? advance() : setTried(true))}
      actions={
        <>
          {at > 0 ? (
            <Button type="button" variant="secondary" onClick={() => (setTried(false), setAt(at - 1))}>
              Back
            </Button>
          ) : null}
          <Button type="submit">{last ? "Answer" : "Next"}</Button>
          <Button type="button" variant="ghost" onClick={skip}>
            You decide
          </Button>
          {large ? <Text type="caption">Skipping lets the agent choose.</Text> : null}
          <Spacer />
          {onStop ? (
            <Button type="button" variant="outlineDanger" onClick={onStop}>
              Stop
            </Button>
          ) : null}
        </>
      }
    >
      <OptionList
        key={field.id}
        label={field.text}
        multiple={field.multiple}
        options={field.options}
        chosen={now}
        problem={tried && !answered ? "Choose an answer or let the agent decide." : undefined}
        onChoose={(val) => {
          setChosen((c) => ({
            ...c,
            [field.id]: field.multiple ? (now.includes(val) ? now.filter((x) => x !== val) : [...now, val]) : [val],
          }));
          if (!field.multiple) setOwn((o) => ({ ...o, [field.id]: "" }));
        }}
      >
        {field.own ? (
          <Input
            aria-label="Something else"
            placeholder="Write another answer…"
            value={text}
            onChange={(e) => {
              setOwn((o) => ({ ...o, [field.id]: e.target.value }));
              if (!field.multiple) setChosen((c) => ({ ...c, [field.id]: [] }));
            }}
          />
        ) : null}
      </OptionList>
    </AskCard>
  );
}
