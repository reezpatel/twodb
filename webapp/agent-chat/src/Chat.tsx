import { messageOf } from "@twodb/app-kit/lib";
import { AgentLog, Alert, Button, ComposerPlace, Disclosure, DropZone, EmptyState, LogNote, PlanSteps, Stack, Text, WorkingLine } from "@twodb/blocks";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Ask } from "./Ask.tsx";
import { addFiles, draftOf, grouped, Log, openQuestion, watchDrafts, type AppAction, type ChatHost, type ChatInfo } from "./lib/index.ts";
import { GroupRow, RowView, type RowActions } from "./Rows.tsx";
import { reached, span } from "./words.ts";
import { Write } from "./Write.tsx";

export interface ChatProps {
  /** Newest state of the chat. */
  chat: ChatInfo;
  /** Must stay the same object for the same chat. For another one, give the window another `key`. */
  host: ChatHost;
  /** What the app itself offers after `/`. */
  actions?: readonly AppAction[];
  onChat?: (id: string) => void;
  onFile?: (path: string) => void;
  /** Nothing can be written, such as to a sub-agent. */
  readOnly?: boolean;
  /** Shows the plan somewhere else. The chat then only says when it has changed. */
  onPlan?: () => void;
  /** Of the same `host`, if something else follows it too. */
  log?: Log;
  /** While nothing was written yet. */
  empty?: ReactNode;
}
const NONE: readonly AppAction[] = [];

/** The chat with an agent: what it does, its questions, and where one writes to it. */
export function Chat({ chat, host, actions = NONE, onChat, onFile, onPlan, log: given, readOnly = false, empty }: ChatProps) {
  const log = useMemo(() => given ?? new Log(host), [given, host]);
  const shown = useSyncExternalStore(log.watch, log.now);
  const draft = useSyncExternalStore(watchDrafts, () => draftOf(chat.id));
  const [error, setError] = useState<string>();
  const { rows, plan, last } = shown;
  const rowActions = useMemo<RowActions>(() => ({ onChat, onFile, onPlan, openPage: host.openPage }), [host, onChat, onFile, onPlan]);
  const items = useMemo(() => grouped(onPlan ? rows : rows.filter((r) => r.type !== "plan")), [rows, onPlan]);
  const question = openQuestion(rows);
  const stop = () => void host.stop().then(() => setError(undefined), (e) => setError(messageOf(e)));

  // Coming back to the window: what is new there now is seen, and a lost connection is tried at once.
  const [front, setFront] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const look = () => {
      setFront(document.visibilityState === "visible");
      if (document.visibilityState === "visible" && log.now().offline) log.again();
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("online", look);
    };
  }, [log]);
  const [atEnd, setAtEnd] = useState(false);
  const seen = chat.seen;
  useEffect(() => {
    if (!front || !atEnd || last <= seen) return;
    const t = setTimeout(() => void host.seen(last).catch(() => {}), 400);
    return () => clearTimeout(t);
  }, [host, front, atEnd, last, seen]);

  if (shown.deleted) return <EmptyState title="This chat was deleted" />;
  const working = chat.status === "working" || chat.status === "sleeping";
  const older = shown.older && shown.ready ? log.more : undefined;
  const inside = (
    <>
      <AgentLog label="Conversation" onOlder={older} onEnd={setAtEnd}>
        {rows.length ? null : shown.ready ? empty : <Text variant="muted">{shown.offline ? `${reached(host)} cannot be reached. It is tried again.` : "Loading…"}</Text>}
        {older ? <LogNote>Older messages are loaded</LogNote> : null}
        {items.map((r) => ("tools" in r ? <GroupRow key={r.key} group={r} actions={rowActions} /> : <RowView key={r.key} row={r} actions={rowActions} />))}
        {working ? <Doing chat={chat} host={host} /> : null}
      </AgentLog>
      <ComposerPlace>
        {shown.offline && rows.length ? <Alert tone="warning">{shown.error ?? `${reached(host)} cannot be reached. This is what was seen last; it connects again by itself.`}</Alert> : null}
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {!onPlan && plan.some((s) => s.state !== "completed") ? (
          <Disclosure label={`Plan: ${plan.filter((s) => s.state === "completed").length} of ${plan.length} done`} defaultOpen>
            <PlanSteps steps={plan} />
          </Disclosure>
        ) : null}
        {readOnly ? null : question ? (
          <Ask key={question.card.question} chat={chat.id} card={question.card} host={host} draft={draft} onStop={stop} />
        ) : (
          <Write chat={chat} host={host} draft={draft} actions={actions} offline={shown.offline} onStop={stop} />
        )}
        {readOnly ? (
          <Stack direction="row" gap="sm" align="center">
            <Text variant="hint" grow>This is a sub-agent. Only the agent above writes to it.</Text>
            {working ? <Button variant="outlineDanger" size="sm" onClick={stop}>Stop</Button> : null}
          </Stack>
        ) : null}
      </ComposerPlace>
    </>
  );
  return readOnly || question || !host.upload ? inside : <DropZone onFiles={(files) => addFiles(chat.id, host, files)}>{inside}</DropZone>;
}

/** What the agent does now, or how long it still waits. */
function Doing({ chat, host }: { chat: ChatInfo; host: ChatHost }) {
  const [now, setNow] = useState(Date.now());
  const until = chat.until;
  useEffect(() => {
    if (until === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  const left = until === null ? undefined : span(until - now);
  if (chat.status === "sleeping")
    return (
      <WorkingLine
        actions={
          <Button variant="link" size="xs" onClick={() => void host.wake().catch(() => {})}>
            Go on now
          </Button>
        }
      >
        Sleeps{left ? `, ${left} left` : ""}
        {chat.about ? `: ${chat.about}` : ""}
      </WorkingLine>
    );
  return (
    <WorkingLine>
      {chat.about ?? "Working"}
      {left ? `, again in ${left}` : ""}
    </WorkingLine>
  );
}
