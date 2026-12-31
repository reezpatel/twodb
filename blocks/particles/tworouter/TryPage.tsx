import { MessageSquare, Send, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, CopyField, EmptyState, Field, ModelPicker, PageHeader, Prose, Row, Rows, Section, Stack, Text, Textarea } from "../../src";
import { OutsideLink } from "../parts/toasts";
import type { ScreenProps } from "./index";
import { answer, chat, connections, modelId, models, question, thinking } from "./mock";
import { ProviderIcon, count } from "./show";
import type { Message } from "./types";

const groups = connections
  .filter((c) => models[c.id]!.length)
  .map((c) => ({
    id: c.id,
    label: c.name,
    icon: <ProviderIcon id={c.provider} />,
    models: models[c.id]!.map((m) => ({ id: modelId(c, m), label: m.id, context: m.context === null ? undefined : count(m.context), thinks: m.thinks, efforts: m.thinks ? m.efforts : [] })),
  }));

export function TryPage({ state, dialog, onDialog }: ScreenProps) {
  // One for the chat and the example, so that somebody can try a model and then take it along.
  const [model, setModel] = useState(groups[0]!.models[0]!.id);
  const pick = { model, onModel: setModel };
  return (
    <>
      <PageHeader title="Use it" description="With everything that knows the API of OpenAI, or right here." />
      {state === "empty" ? (
        <EmptyState icon={<MessageSquare />} title="There are no models yet" action={<a href="#/tworouter">Add a connection</a>} />
      ) : (
        <Stack gap="lg">
          <Chat {...pick} state={state} picking={dialog === "model"} onPicking={(open) => onDialog(open ? "model" : null)} />
          <Api {...pick} />
        </Stack>
      )}
    </>
  );
}

const asked: Message = { role: "user", content: question };
const starts: Record<string, Message[]> = { chat, thinking: [asked, { role: "assistant", content: "", thinking }], error: [asked] };

interface Pick {
  model: string;
  onModel: (id: string) => void;
}

function Chat({ model, onModel, state, picking, onPicking }: Pick & { state: string | null; picking: boolean; onPicking: (open: boolean) => void }) {
  const [effort, setEffort] = useState("");
  const [text, setText] = useState("");
  const [all, setAll] = useState<Message[]>(starts[state ?? ""] ?? []);
  const [error, setError] = useState(state === "error" ? "The provider answered with 429: Too many requests. Try again in 20 seconds." : undefined);
  const [busy, setBusy] = useState(state === "thinking");
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearInterval(timer.current), []);
  const stop = () => {
    window.clearInterval(timer.current);
    setBusy(false);
  };
  /** Thinks first and then answers, always the same. */
  const send = () => {
    const before: Message[] = [...all, { role: "user", content: text.trim() }];
    let at = 0;
    setBusy(true);
    setError(undefined);
    setText("");
    setAll([...before, { role: "assistant", content: "" }]);
    timer.current = window.setInterval(() => {
      at += 6;
      setAll([...before, { role: "assistant", thinking: thinking.slice(0, at), content: answer.slice(0, Math.max(0, at - thinking.length)) }]);
      if (at >= thinking.length + answer.length) stop();
    }, 40);
  };
  return (
    <Section
      title="Chat"
      description="Nothing of it is saved."
      actions={
        all.length ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => (setAll([]), setError(undefined))}>
            Start over
          </Button>
        ) : null
      }
    >
      <ModelPicker groups={groups} value={model} onChange={onModel} effort={effort} onEffortChange={setEffort} open={picking} onOpenChange={onPicking} />
      {all.length ? (
        <Rows>
          {all.map((m, i) => (
            <Row
              key={i}
              title={<Text as="span" variant="subheading">{m.role === "user" ? "You" : model}</Text>}
              description={
                <>
                  {m.thinking ? <Prose tone="quiet">{m.thinking}</Prose> : null}
                  <Prose>{m.content || (busy && !m.thinking ? "…" : "")}</Prose>
                </>
              }
            />
          ))}
        </Rows>
      ) : null}
      {error ? (
        <Alert tone="danger" icon>
          {error}
        </Alert>
      ) : null}
      <Field label="Message">
        <Textarea
          value={text}
          rows={3}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (text.trim() && !busy) send();
          }}
        />
      </Field>
      <Stack direction="row" justify="end">
        {busy ? (
          <Button variant="secondary" onClick={stop}>
            <Square /> Stop
          </Button>
        ) : (
          <Button disabled={!text.trim()} onClick={send}>
            <Send /> Send
          </Button>
        )}
      </Stack>
    </Section>
  );
}

function Api({ model, onModel }: Pick) {
  const url = "https://app.example.com/api/x/tworouter/v1";
  const example = `curl ${url}/chat/completions \\
  -H "Authorization: Bearer $TWODB_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${model}", "messages": [{"role": "user", "content": "Hello"}]}'`;
  return (
    <Section title="In scripts and other apps" description={<>Enter this address where an app asks for the base URL of OpenAI. As key, use an <OutsideLink>API key</OutsideLink> of this workspace.</>}>
      <CopyField label="Address" value={url} />
      <ModelPicker label="Model of the example" groups={groups} value={model} onChange={onModel} />
      <CopyField font="mono" label="Example" value={example} />
    </Section>
  );
}
