import { messageOf } from "@twodb/app-kit/lib";
import { Alert, AskCard, Button, Input, Markdown, OptionList, Spacer, Text, useLargeViewport } from "@twodb/blocks";
import { useState } from "react";
import type { QuestionCard } from "./api/worker.ts";
import { answersOf, changeDraft, choose, isFilled, NOTHING, problemOf, write, type ChatHost, type Draft, type Filled } from "./lib/index.ts";

const SKIPPED: Filled = { ...NOTHING, skipped: true };

/**
 * Takes the place of the composer until everything is answered: one question after the other, and all answers are sent together at the
 * end. What was filled in stays, also when another chat is opened.
 */
export function Ask({ chat, card, host, draft, onStop }: { chat: string; card: QuestionCard; host: ChatHost; draft: Draft; onStop: () => void }) {
  const { fields } = card;
  const filled = draft.filled[card.question] ?? {};
  // Coming back, it goes on with the first one that is open.
  const [at, setAt] = useState(() => {
    const open = fields.findIndex((f) => !isFilled(filled[f.id]) && !filled[f.id]?.skipped);
    return open < 0 ? Math.max(0, fields.length - 1) : open;
  });
  /** Went on without an answer. */
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const large = useLargeViewport();
  const set = (field: string, f: Filled) => changeDraft(chat, (d) => ({ filled: { ...d.filled, [card.question]: { ...d.filled[card.question], [field]: f } } }));
  const forget = () => changeDraft(chat, (d) => ({ filled: Object.fromEntries(Object.entries(d.filled).filter(([q]) => q !== card.question)) }));
  const to = (next: number) => {
    setTried(false);
    setAt(next);
  };
  const send = async (all: Record<string, Filled>) => {
    if (busy) return;
    const wrong = fields.findIndex((f) => problemOf(f, all[f.id]));
    if (wrong >= 0) {
      setAt(wrong);
      return setTried(true);
    }
    setBusy(true);
    setError(undefined);
    try {
      await host.answer(card.question, answersOf(card, all));
      forget();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const many = fields.length > 1;
  const f = card.url ? undefined : fields[at];
  const x = (f && filled[f.id]) ?? NOTHING;
  const last = at >= fields.length - 1;
  const next = (all: Record<string, Filled>) => (last ? void send(all) : to(at + 1));
  const skip = () => {
    // Something that must be answered can only be left out with all the others.
    if (!f || f.required) return void send(Object.fromEntries(fields.map((f) => [f.id, SKIPPED])));
    set(f.id, SKIPPED);
    next({ ...filled, [f.id]: SKIPPED });
  };
  const only = f?.options.length === 0;
  return (
    <AskCard
      title={card.url ? "Open this page to go on" : many ? `Question ${at + 1} of ${fields.length}` : "The agent has a question"}
      onSubmit={() => {
        if (card.url) host.openPage(card.url);
        if (!f) return void send(filled);
        if (isFilled(x) && !problemOf(f, x)) return next(filled);
        setTried(true);
      }}
      actions={
        <>
          {at ? (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => to(at - 1)}>
              Back
            </Button>
          ) : null}
          <Button type="submit" loading={busy}>
            {card.url ? "Open" : last ? "Answer" : "Next"}
          </Button>
          <Button variant="ghost" type="button" disabled={busy} title={card.url ? undefined : "The agent decides itself"} onClick={skip}>
            {card.url ? "Do not open" : f?.required && many ? "Skip all" : "Skip"}
          </Button>
          {large && !card.url ? <Text variant="caption">When skipped, the agent decides itself.</Text> : null}
          <Spacer />
          <Button variant="outlineDanger" type="button" onClick={onStop}>
            Stop
          </Button>
        </>
      }
    >
      {card.text && card.text !== fields[0]?.text ? <Markdown>{card.text}</Markdown> : null}
      {card.url ? <Text variant="mono" wrap="anywhere">{card.url}</Text> : null}
      {f ? (
        <OptionList
          key={f.id}
          label={f.text}
          options={f.kind === "yes_no" && only ? [{ value: "true", name: "Yes" }, { value: "false", name: "No" }] : f.options}
          chosen={x.chosen}
          multiple={f.multiple}
          onChoose={(v) => set(f.id, choose(f, x, v))}
          problem={tried ? (problemOf(f, x) ?? (isFilled(x) ? undefined : "Choose an answer, or skip the question.")) : undefined}
        >
          {(f.own || only) && f.kind !== "yes_no" ? (
            <Input aria-label={only ? f.text : "Something else"} placeholder={only ? "Your answer" : "Something else"} autoFocus={only} inputMode={f.kind === "number" ? "decimal" : undefined} value={x.own} onChange={(e) => set(f.id, write(f, x, e.target.value))} />
          ) : null}
        </OptionList>
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </AskCard>
  );
}
