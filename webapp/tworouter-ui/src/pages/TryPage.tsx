import { MessageSquare, Send, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, CopyField, EmptyState, Field, ModelPicker, type ModelGroup, PageHeader, Prose, Row, Rows, Section, Stack, Text, Textarea } from "@twodb/blocks";
import { codeOf, Loaded, messageOf } from "@twodb/app-kit";
import { Link } from "react-router";
import type { Connection, ModelOf } from "../api/tworouter.ts";
import { useHost, useRead } from "../host.ts";
import { usePlace } from "../parts/place.tsx";
import { Shell } from "../parts/Shell.tsx";
import { ProviderIcon, count } from "../parts/show.tsx";

interface Message {
  role: "user" | "assistant";
  content: string;
  thinking?: string;
}
const groupsOf = (connections: Connection[], models: ModelOf[]): ModelGroup[] =>
  connections
    .map((c) => ({
      id: c.id,
      label: c.name,
      icon: <ProviderIcon id={c.provider} />,
      models: models
        .filter((m) => m.connection === c.id)
        .map(({ id, model: m }) => ({ id, label: m.id, context: m.context === null ? undefined : count(m.context), thinks: m.thinks, efforts: m.thinks ? (m.efforts.length ? m.efforts : EFFORTS) : [] })),
    }))
    .filter((g) => g.models.length);
/** What the server understands for all of them, if the provider names none. */
const EFFORTS = ["off", "low", "medium", "high"];

export function TryPage() {
  const { base } = usePlace();
  const connections = useRead("connections", "tworouter.connections.list", {});
  const models = useRead("models", "tworouter.models.all", {});
  return (
    <Shell active="/try">
      <PageHeader title="Use it" description="With everything that knows the API of OpenAI, or right here." />
      <Loaded of={connections}>
        {(connections) => (
          <Loaded of={models}>
            {(models) => {
              const groups = groupsOf(connections, models);
              return groups.length ? <Use groups={groups} /> : <EmptyState icon={<MessageSquare />} title="There are no models yet" action={<Link to={base}>Add a connection</Link>} />;
            }}
          </Loaded>
        )}
      </Loaded>
    </Shell>
  );
}

interface Pick {
  groups: ModelGroup[];
  model: string;
  onModel: (id: string) => void;
}
function Use({ groups }: { groups: ModelGroup[] }) {
  // One for the chat and the example, so that somebody can try a model and then take it along.
  const [model, setModel] = useState(groups[0]!.models[0]!.id);
  const pick = { groups, model, onModel: setModel };
  return (
    <Stack gap="lg">
      <Chat {...pick} />
      <Api {...pick} />
    </Stack>
  );
}

function Chat({ groups, model, onModel }: Pick) {
  const host = useHost();
  const [effort, setEffort] = useState("");
  const [text, setText] = useState("");
  const [all, setAll] = useState<Message[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController>(undefined);
  useEffect(() => () => running.current?.abort(), []);
  const send = async () => {
    const own = new AbortController();
    running.current = own;
    const asked: Message[] = [...all, { role: "user", content: text.trim() }];
    const known = groups.flatMap((g) => g.models).find((m) => m.id === model)?.efforts?.includes(effort);
    let answer = "";
    let thinking = "";
    setBusy(true);
    setError(undefined);
    setText("");
    setAll([...asked, { role: "assistant", content: "" }]);
    try {
      const body = { model, messages: asked.map(({ role, content }) => ({ role, content })), ...(known && { reasoning_effort: effort }) };
      await host.stream(
        "tworouter.chat.stream",
        { body },
        (piece) => {
          const delta = (piece as { choices: { delta: { content?: string; reasoning_content?: string } }[] }).choices[0]?.delta;
          answer += delta?.content ?? "";
          thinking += delta?.reasoning_content ?? "";
          setAll([...asked, { role: "assistant", content: answer, thinking }]);
        },
        own.signal,
      );
    } catch (e) {
      if (codeOf(e) !== "cancelled") setError(messageOf(e));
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
      <ModelPicker groups={groups} value={model} onChange={onModel} effort={effort} onEffortChange={setEffort} />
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

function Api({ groups, model, onModel }: Pick) {
  const { keysPage } = usePlace();
  const url = `${location.origin}/api/x/tworouter/v1`;
  const example = `curl ${url}/chat/completions \\
  -H "Authorization: Bearer $TWODB_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${model}", "messages": [{"role": "user", "content": "Hello"}]}'`;
  return (
    <Section title="In scripts and other apps" description={<>Enter this address where an app asks for the base URL of OpenAI. As key, use an <Link to={keysPage}>API key</Link> of this workspace.</>}>
      <CopyField label="Address" value={url} />
      <ModelPicker label="Model of the example" groups={groups} value={model} onChange={onModel} />
      <CopyField font="mono" label="Example" value={example} />
    </Section>
  );
}
