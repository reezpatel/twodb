import { useCallback, useEffect, useRef, useState } from "react";
import { Bot } from "lucide-react";
import {
  Alert,
  Button,
  ChatBubble,
  ChatThread,
  EmptyState,
  Markdown,
  PixelDotsLoader,
  PromptInput,
  PromptInputActions,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputToolbar,
  Stack,
} from "@twodb/blocks";
import type { Client, ZiaSession } from "./client";

const POLL_BUSY_MS = 1500;
const POLL_IDLE_MS = 15000;

/** The workspace's single Zia conversation. Polls the Decode session while a run is active. */
export function ChatView({ client }: { client: Client }) {
  const [session, setSession] = useState<ZiaSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await client.open();
      if (alive.current) {
        setSession(next);
        setError(null);
      }
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    }
  }, [client]);

  useEffect(() => {
    alive.current = true;
    setSession(null);
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  const busy = Boolean(session?.running || session?.compacting || sending);
  useEffect(() => {
    const timer = setInterval(() => void refresh(), busy ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  const send = async (text: string) => {
    setSending(true);
    try {
      await client.send(text);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  if (session?.setupRequired)
    return (
      <EmptyState
        size="fill"
        icon={<Bot />}
        title="Zia is not configured yet"
        description={session.setupRequired}
        action={
          <Button variant="primary" onClick={() => client.openSettings()}>
            Open settings
          </Button>
        }
      />
    );

  const messages = (session?.messages ?? []).filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim() && !m.meta?.system);

  return (
    <Stack fill>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <ChatThread followKey={`${messages.length}:${messages.at(-1)?.content.length ?? 0}:${busy}`}>
        {messages.length === 0 && session ? (
          <EmptyState size="fill" icon={<Bot />} title="Say hi to Zia" description="Zia can use every tool configured in this workspace." />
        ) : null}
        {messages.map((m) => (
          <ChatBubble key={m.id} from={m.role === "user" ? "user" : "assistant"}>
            {m.role === "user" ? m.content : <Markdown text={m.content} />}
          </ChatBubble>
        ))}
        {busy ? <PixelDotsLoader /> : null}
      </ChatThread>
      <Stack padding="md">
        <PromptInput disabled={!session} isStreaming={Boolean(session?.running)} onStop={() => void client.stop().then(refresh)} onSubmit={(text) => void send(text)}>
          <PromptInputTextarea placeholder="Message Zia" />
          <PromptInputToolbar>
            <PromptInputActions />
            <PromptInputSubmit />
          </PromptInputToolbar>
        </PromptInput>
      </Stack>
    </Stack>
  );
}
