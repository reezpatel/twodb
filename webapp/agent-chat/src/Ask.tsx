import { messageOf } from "@twodb/app-kit/lib";
import { Alert, AskCard, Button, Input, Markdown, OptionList, Stack, Text } from "@twodb/blocks";
import { useState } from "react";
import type { QuestionCard } from "./api/worker.ts";
import { answersOf, changeDraft, choose, isFilled, NOTHING, problemOf, write, type ChatHost, type Draft, type Filled } from "./lib/index.ts";

/** Takes the place of the composer until the question is answered. What was filled in stays, also when another chat is opened. */
export function Ask({ chat, card, host, draft, onStop }: { chat: string; card: QuestionCard; host: ChatHost; draft: Draft; onStop: () => void }) {
  const filled = draft.filled[card.question] ?? {};
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (field: string, f: Filled) => changeDraft(chat, (d) => ({ filled: { ...d.filled, [card.question]: { ...d.filled[card.question], [field]: f } } }));
  const forget = () => changeDraft(chat, (d) => ({ filled: Object.fromEntries(Object.entries(d.filled).filter(([q]) => q !== card.question)) }));
  const send = async (all: Record<string, Filled>) => {
    if (busy) return;
    setTried(true);
    if (card.fields.some((f) => problemOf(f, all[f.id]))) return;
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
  const one = card.fields.length === 1;
  return (
    <AskCard
      title={card.url ? "Open this page to go on" : one ? "The agent has a question" : `The agent has ${card.fields.length} questions`}
      onSubmit={() => {
        if (card.url) host.openPage(card.url);
        void send(filled);
      }}
      actions={
        <>
          <Button type="submit" loading={busy}>
            {card.url ? "Open" : "Answer"}
          </Button>
          <Button variant="ghost" type="button" disabled={busy} onClick={() => void send(Object.fromEntries(card.fields.map((f) => [f.id, { ...NOTHING, skipped: true }])))}>
            {card.url ? "Do not open" : one ? "Skip" : "Skip all"}
          </Button>
          <Text variant="caption" grow>
            {card.url ? null : "When skipped, the agent decides itself."}
          </Text>
          <Button variant="outlineDanger" type="button" onClick={onStop}>
            Stop
          </Button>
        </>
      }
    >
      {card.text && card.text !== card.fields[0]?.text ? <Markdown>{card.text}</Markdown> : null}
      {card.url ? <Text variant="mono" wrap="anywhere">{card.url}</Text> : null}
      {card.fields.map((f, i) => {
        const x = filled[f.id] ?? NOTHING;
        const only = f.options.length === 0;
        return (
          <OptionList
            key={f.id}
            label={f.text}
            options={f.kind === "yes_no" && only ? [{ value: "true", name: "Yes" }, { value: "false", name: "No" }] : f.options}
            chosen={x.chosen}
            multiple={f.multiple}
            onChoose={(v) => set(f.id, choose(f, x, v))}
            problem={tried ? problemOf(f, x) : undefined}
          >
            {(f.own || only) && f.kind !== "yes_no" ? (
              <Input aria-label={only ? f.text : "Something else"} placeholder={only ? "Your answer" : "Something else"} autoFocus={only && i === 0} inputMode={f.kind === "number" ? "decimal" : undefined} value={x.own} onChange={(e) => set(f.id, write(f, x, e.target.value))} />
            ) : null}
            {one || f.required ? null : (
              <Stack direction="row">
                <Button type="button" variant={x.skipped ? "selected" : "quiet"} size="xs" aria-pressed={x.skipped} onClick={() => set(f.id, x.skipped ? NOTHING : { ...NOTHING, skipped: true })}>
                  {x.skipped ? "Skipped" : isFilled(x) ? "Skip instead" : "Skip"}
                </Button>
              </Stack>
            )}
          </OptionList>
        );
      })}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </AskCard>
  );
}
