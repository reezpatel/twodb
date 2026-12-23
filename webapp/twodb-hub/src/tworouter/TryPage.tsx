import { Alert, Button, CopyField, EmptyState, Field, PageHeader, Prose, Row, Rows, Section, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { MessageSquare, Send, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { messageOf, stream } from "../api/client.ts";
import { useHere, useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";

interface Message {
  role: "user" | "assistant";
  content: string;
  thinking?: string;
}
const efforts = ["", "off", "low", "medium", "high", "max"].map((value) => ({ value, label: value ? `Thinking: ${value}` : "Thinking: as usual" }));

export function TryPage() {
  const { me } = useHere();
  const models = useRead("tworouter.models.all", {}, me.workspace);
  return (
    <>
      <PageHeader title="Use it" description="With everything that knows the API of OpenAI, or right here." />
      <Loaded of={models}>
        {(all) =>
          all.length ? (
            <Stack gap="lg">
              <Chat models={all.map((m) => m.id)} />
              <Api model={all[0]!.id} />
            </Stack>
          ) : (
            <EmptyState icon={<MessageSquare />} title="There are no models yet" action={<Link to="..">Add a connection</Link>} />
          )
        }
      </Loaded>
    </>
  );
}

function Chat({ models }: { models: string[] }) {
  const { me } = useHere();
  const [model, setModel] = useState(models[0]!);
  const [effort, setEffort] = useState("");
  const [text, setText] = useState("");
  const [all, setAll] = useState<Message[]>([]);
  const [error, setError] = useState<string>();
  const running = useRef<AbortController>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => running.current?.abort(), []);
  const send = async () => {
    const own = new AbortController();
    running.current = own;
    const asked: Message[] = [...all, { role: "user", content: text.trim() }];
    let answer = "";
    let thinking = "";
    setBusy(true);
    setError(undefined);
    setText("");
    setAll([...asked, { role: "assistant", content: "" }]);
    try {
      const body = { model, messages: asked.map(({ role, content }) => ({ role, content })), ...(effort && { reasoning_effort: effort }) };
      for await (const piece of stream("tworouter.chat.stream", { body }, me.workspace, own.signal)) {
        const delta = (piece as { choices: { delta: { content?: string; reasoning_content?: string } }[] }).choices[0]?.delta;
        answer += delta?.content ?? "";
        thinking += delta?.reasoning_content ?? "";
        setAll([...asked, { role: "assistant", content: answer, thinking }]);
      }
    } catch (e) {
      if (!own.signal.aborted) setError(messageOf(e));
    }
    if (!answer) setAll(asked);
    setBusy(false);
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
      <Stack direction="row" gap="sm" wrap>
        <Stack grow>
          <Select aria-label="Model" options={models.map((m) => ({ value: m, label: m }))} value={model} onValueChange={setModel} searchable />
        </Stack>
        <Select aria-label="Thinking" options={efforts} value={effort} onValueChange={setEffort} />
      </Stack>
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
            if (text.trim() && !busy) void send();
          }}
        />
      </Field>
      <Stack direction="row" justify="end">
        {busy ? (
          <Button variant="secondary" onClick={() => running.current?.abort()}>
            <Square /> Stop
          </Button>
        ) : (
          <Button disabled={!text.trim()} onClick={() => void send()}>
            <Send /> Send
          </Button>
        )}
      </Stack>
    </Section>
  );
}

function Api({ model }: { model: string }) {
  const { me } = useHere();
  const url = `${location.origin}/api/x/tworouter/v1`;
  const example = `curl ${url}/chat/completions \\
  -H "Authorization: Bearer $TWODB_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${model}", "messages": [{"role": "user", "content": "Hello"}]}'`;
  return (
    <Section title="In scripts and other apps" description={<>Enter this address where an app asks for the base URL of OpenAI. As key, use an <Link to={`/w/${me.workspace}/keys`}>API key</Link> of this workspace.</>}>
      <CopyField label="Address" value={url} />
      <CopyField label="Example" value={example} />
    </Section>
  );
}
