import { useCallback, useEffect, useRef, useState, type UIEvent } from "react";
import {
  artisanClient,
  type AskInfo,
  type MessageInfo,
  type QueueItemInfo,
  type SessionDetail,
  type UploadedAttachment,
  type UsageInfo,
} from "../../../lib/decode-client.js";
import { useWorkspaceWs } from "../../../lib/workspace-ws.js";
import { createDeltaBatcher } from "../../../lib/deltaBatcher.js";
import { copyTraceOpenState, forgetTraceOpenState } from "@twodb/blocks";

/** Client-measured thinking span of one round (ms epoch). */
export interface ThinkingTiming {
  startedAt: number;
  endedAt: number | null;
}

/** Saved-message thinking timings measured live, keyed by the persisted message id. Survives remounts of the hook. */
const savedThinkingTimings = new Map<string, ThinkingTiming>();
export function thinkingTimingFor(messageId: string): ThinkingTiming | undefined {
  return savedThinkingTimings.get(messageId);
}

/** A stream frame older than this still counts as "the run is alive" when a stale snapshot says idle. */
const STREAM_ALIVE_MS = 8_000;

/** Reuse the previous message objects when nothing changed, so memoised rows don't re-render on every refetch. */
export function mergeMessages(prev: MessageInfo[], next: MessageInfo[]): MessageInfo[] {
  if (prev.length === 0) return next;
  const byId = new Map(prev.map((m) => [m.id, m]));
  let same = prev.length === next.length;
  const merged = next.map((m, i) => {
    const old = byId.get(m.id);
    const reuse =
      old && old.content === m.content && old.role === m.role && old.createdAt === m.createdAt && JSON.stringify(old.meta) === JSON.stringify(m.meta);
    const out = reuse ? old : m;
    if (prev[i] !== out) same = false;
    return out;
  });
  return same ? prev : merged;
}

function mergeDetail(prev: SessionDetail | null, next: SessionDetail): SessionDetail {
  return prev && prev.id === next.id ? { ...next, messages: mergeMessages(prev.messages, next.messages) } : next;
}

/**
 * Live session state: initial fetch + WS frame application for one joined
 * session. Streams deltas into a pending assistant bubble, tool events into
 * the transcript, ask_user into an inline widget, usage into the footer.
 *
 * The steering queue and the active ask_user live on the SERVER (see
 * session-runner.ts): messages typed while a run is in flight are POSTed and
 * queued there, so a client disconnect/reload loses nothing, every viewer
 * sees the same queue, and a client that (re)joins while a question is open
 * gets it via the WS state frame / session fetch and shows the dialog again.
 */
export function useSessionChat(sessionId: string) {
  const { socket, onFrame } = useWorkspaceWs();
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streamText, setStreamText] = useState("");
  const [thinking, setThinking] = useState("");
  /** Measured start/end of the live reasoning (first reasoning delta → first non-reasoning event). */
  const [thinkingTiming, setThinkingTiming] = useState<ThinkingTiming | null>(null);
  const thinkingTimingRef = useRef<ThinkingTiming | null>(null);
  const [toolEvents, setToolEvents] = useState<Array<{ id: string; name: string; args: Record<string, unknown>; output?: string; ok?: boolean }>>([]);
  const [ask, setAsk] = useState<AskInfo | null>(null);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const [queue, setQueue] = useState<QueueItemInfo[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  /** Prepend scroll compensation: captured before prepending older rounds. */
  const anchorRef = useRef<{ height: number; top: number } | null>(null);
  /** True while the user is scrolled up (reading history / paging back). */
  const userScrolledUpRef = useRef(false);
  /** Set until the first state frame/refresh arrives: a live ask from the
   * server must win over optimistic local clears after a reconnect. */
  const syncedRef = useRef(false);
  const activeIdRef = useRef(sessionId);
  activeIdRef.current = sessionId;
  /** A /compact call is in flight but the server has not broadcast its flag yet: a snapshot taken in that window
   *  must not switch the indicator off again. */
  const compactPendingRef = useRef(false);
  /** Last time any stream frame (delta / tool / run_start) arrived: proves the run is alive when a snapshot says idle. */
  const lastStreamAtRef = useRef(0);
  const aliveRecently = () => Date.now() - lastStreamAtRef.current < STREAM_ALIVE_MS;

  // Streaming text is flushed once per animation frame (not once per token).
  const batcherRef = useRef<ReturnType<typeof createDeltaBatcher<"text" | "thinking">> | null>(null);
  if (!batcherRef.current) {
    batcherRef.current = createDeltaBatcher<"text" | "thinking">((batch) => {
      if (batch.text) setStreamText((prev) => prev + batch.text);
      if (batch.thinking) setThinking((prev) => prev + batch.thinking);
    });
  }
  const batcher = batcherRef.current;

  const markStreaming = () => {
    lastStreamAtRef.current = Date.now();
    // A stream frame for a session we think is idle (e.g. a subagent opened mid-run, state frame lost) = running.
    setRunning(true);
  };
  const startThinking = () => {
    if (!thinkingTimingRef.current) {
      thinkingTimingRef.current = { startedAt: Date.now(), endedAt: null };
      setThinkingTiming(thinkingTimingRef.current);
    }
  };
  const endThinking = () => {
    const t = thinkingTimingRef.current;
    if (t && t.endedAt === null) {
      thinkingTimingRef.current = { ...t, endedAt: Date.now() };
      setThinkingTiming(thinkingTimingRef.current);
    }
  };
  const resetThinking = () => {
    thinkingTimingRef.current = null;
    setThinkingTiming(null);
  };
  /** After the saved rows load: attach the measured timing to the newest assistant row and hand over remembered open state. */
  const handoff = (messages: MessageInfo[]) => {
    endThinking();
    const t = thinkingTimingRef.current;
    let lastUser = -1;
    messages.forEach((m, i) => {
      if (m.role === "user") lastUser = i;
    });
    const firstAssistant = messages.slice(lastUser + 1).find((m) => m.role === "assistant");
    const newest = [...messages].reverse().find((m) => m.role === "assistant" && Array.isArray(m.meta?.thinking) && (m.meta?.thinking as unknown[]).length > 0);
    if (t && newest && !savedThinkingTimings.has(newest.id)) savedThinkingTimings.set(newest.id, { startedAt: t.startedAt, endedAt: t.endedAt ?? Date.now() });
    if (newest) copyTraceOpenState("think-live", `think-${newest.id}-0`);
    if (firstAssistant) copyTraceOpenState("live", `trace-${firstAssistant.id}`);
    forgetTraceOpenState("think-live");
    forgetTraceOpenState("live");
    resetThinking();
  };

  const refresh = useCallback(async () => {
    try {
      const d = await artisanClient.getSession(sessionId);
      if (activeIdRef.current !== sessionId) return;
      setDetail((prev) => mergeDetail(prev, d));
      setUsage(d.usage);
      // A snapshot may lag the stream (child sessions): never flip a live run to idle while frames are arriving.
      setRunning(d.running || aliveRecently());
      setCompacting(d.compacting || compactPendingRef.current);
      setQueue(d.queue);
      if (d.ask) setAsk(d.ask);
      syncedRef.current = true;
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [sessionId]);

  useEffect(() => {
    // Drop the previous session's transcript immediately so it never shows
    // (or feeds pagination) while the new session loads.
    setDetail(null);
    setUsage(null);
    setRunning(false);
    setCompacting(false);
    setThinking("");
    resetThinking();
    batcher.clear();
    lastStreamAtRef.current = 0;
    setLoadingOlder(false);
    anchorRef.current = null;
    userScrolledUpRef.current = false;
    void refresh();
    setStreamText("");
    setToolEvents([]);
    setAsk(null);
    setQueue([]);
    syncedRef.current = false;
    socket.send({ type: "join", sessionId });
    return () => {
      batcher.clear();
      socket.send({ type: "leave", sessionId });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, refresh, socket]);

  /** Sends text — queued server-side while a run is in flight. */
  const send = useCallback(
    async (text: string, attachments?: UploadedAttachment[]) => {
      if (!running) setStreamText("");
      try {
        await artisanClient.sendMessage(sessionId, text, attachments);
        // run_start / queue come back via WS frames; also poke for the user row
        void refresh();
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [sessionId, running, refresh],
  );

  const removeQueued = useCallback(
    (id: string) => {
      setQueue((prev) => prev.filter((q) => q.id !== id));
      void artisanClient.removeQueuedMessage(sessionId, id).catch(() => void refresh());
    },
    [sessionId, refresh],
  );

  /** Send the queued messages now: the server aborts the current run and
   * dispatches the queue the moment the run ends. */
  const sendQueueNow = useCallback(() => {
    void artisanClient.sendQueueNow(sessionId).catch((e) => setError((e as Error).message));
  }, [sessionId]);

  useEffect(() => {
    const off = onFrame((frame) => {
      if (frame.sessionId !== sessionId) return;
      switch (frame.type) {
        case "state": {
          // Catch-up on (re)join: the server's runtime state is authoritative
          // — a run started while this client was away, the shared queue, and
          // an ask_user question still waiting for an answer.
          // Authoritative when present; a missing flag (older server) leaves the current value alone. A run that is
          // visibly streaming right now outranks an idle snapshot.
          if (typeof frame.running === "boolean") setRunning(frame.running || aliveRecently());
          // The compaction flag is the server's (a compaction started by another tab / before a switch is still live).
          if (typeof frame.compacting === "boolean") setCompacting(frame.compacting);
          setQueue((frame.queue as QueueItemInfo[]) ?? []);
          const serverAsk = (frame.ask as AskInfo | null) ?? null;
          if (serverAsk) setAsk(serverAsk);
          else if (!syncedRef.current) setAsk(null);
          syncedRef.current = true;
          void refresh();
          break;
        }
        case "run_start":
          markStreaming();
          forgetTraceOpenState("think-live");
          forgetTraceOpenState("live");
          batcher.clear();
          setQueue([]);
          setStreamText("");
          setThinking("");
          resetThinking();
          setToolEvents([]);
          break;
        case "round_start":
          markStreaming();
          break;
        case "delta":
          markStreaming();
          endThinking(); // first answer token ends the reasoning span
          batcher.push("text", String(frame.text ?? ""));
          break;
        case "thinking_delta":
          markStreaming();
          startThinking();
          batcher.push("thinking", String(frame.text ?? ""));
          break;
        case "tool_start":
          markStreaming();
          endThinking();
          setToolEvents((prev) => [...prev, { id: String(frame.id), name: String(frame.name), args: (frame.args as Record<string, unknown>) ?? {} }]);
          break;
        case "tool_result":
          markStreaming();
          setToolEvents((prev) => prev.map((t) => (t.id === frame.id ? { ...t, output: String(frame.output ?? ""), ok: Boolean(frame.ok) } : t)));
          break;
        case "message_done":
          // Swap the streamed text for the saved message in one render, so the
          // text never disappears (or shows twice) while the transcript reloads.
          batcher.flushNow();
          endThinking();
          void artisanClient
            .getSession(sessionId)
            .then((d) => {
              if (activeIdRef.current !== sessionId) return;
              handoff(d.messages);
              setDetail((prev) => mergeDetail(prev, d));
              setUsage(d.usage);
              // message_done only ends a round; tools/next rounds may follow — `done` ends the run.
              setRunning((r) => r || d.running);
              setQueue(d.queue);
              setStreamText("");
              setThinking("");
            })
            .catch(() => {
              setStreamText("");
              setThinking("");
              resetThinking();
            });
          break;
        case "ask_user":
          setAsk({ askId: String(frame.askId), questions: (frame.questions as AskInfo["questions"]) ?? [] });
          break;
        case "ask_resolved":
          setAsk(null);
          break;
        case "usage":
          setUsage(frame.usage as UsageInfo);
          break;
        case "status":
          // The compaction flag itself arrives as a `compacting` frame from the server.
          if (/compacting/i.test(String(frame.text ?? ""))) setCompacting(true);
          else setStatus(String(frame.text ?? ""));
          break;
        case "compacting":
          setCompacting(Boolean(frame.compacting));
          if (frame.compacting) setStatus(null);
          break;
        case "new_thread":
          void refresh();
          break;
        case "session_renamed":
          setDetail((d) => (d ? { ...d, title: String(frame.title) } : d));
          break;
        case "plan":
          setDetail((d) => (d ? { ...d, plan: (frame.plan as SessionDetail["plan"]) ?? null } : d));
          break;
        case "compaction_done":
          setCompacting(false);
          setStatus(null);
          void refresh();
          break;
        case "error":
          setError(String(frame.message ?? "error"));
          break;
        case "done":
          // The run is over the moment this frame lands — clear `running`
          // synchronously so the composer stops steering right away. Queued
          // messages are dispatched server-side (done → drain there).
          lastStreamAtRef.current = 0;
          batcher.flushNow();
          setRunning(false);
          setCompacting(false);
          setStatus(null);
          // Saved messages now carry every tool call — drop the live copies once loaded.
          void artisanClient
            .getSession(sessionId)
            .then((d) => {
              if (activeIdRef.current !== sessionId) return;
              handoff(d.messages);
              setDetail((prev) => mergeDetail(prev, d));
              setUsage(d.usage);
              setQueue(d.queue);
              setToolEvents([]);
              setStreamText("");
              setThinking("");
            })
            .catch(() => {
              setToolEvents([]);
            });
          break;
      }
    });
    return off;
  }, [onFrame, sessionId, refresh]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // Older rounds were just prepended — keep the same content in view
    // instead of jumping (and without triggering another top-load).
    if (anchorRef.current) {
      el.scrollTop = el.scrollHeight - anchorRef.current.height + anchorRef.current.top;
      anchorRef.current = null;
      return;
    }
    if (!userScrolledUpRef.current) el.scrollTo({ top: el.scrollHeight });
  }, [streamText, toolEvents.length, detail?.messages.length, detail?.messages[0]?.id]);

  /** Load the previous rounds of history (scroll-up pagination). Prepends
   * to the loaded window and keeps the viewport on the same message. */
  const loadOlder = useCallback(async () => {
    if (loadingOlder) return;
    const oldest = detail?.messages[0];
    if (!oldest || !detail?.hasMoreMessages) return;
    const el = scroller.current;
    anchorRef.current = el ? { height: el.scrollHeight, top: el.scrollTop } : null;
    setLoadingOlder(true);
    try {
      const page = await artisanClient.getSessionMessages(sessionId, oldest.createdAt);
      if (activeIdRef.current !== sessionId) return;
      setDetail((d) => (d ? { ...d, messages: [...page.messages, ...d.messages], hasMoreMessages: page.hasMore } : d));
    } catch (e) {
      anchorRef.current = null;
      setError((e as Error).message);
    } finally {
      setLoadingOlder(false);
    }
  }, [sessionId, detail, loadingOlder]);

  /** Track the user's scroll position: near the top loads older rounds; the
   * stick-to-bottom effect only runs while the user is at the bottom. */
  const onScroll = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      userScrolledUpRef.current = el.scrollHeight - el.scrollTop - el.clientHeight > 80;
      if (el.scrollTop < 80 && !loadingOlder && detail?.hasMoreMessages) void loadOlder();
    },
    [loadingOlder, detail?.hasMoreMessages, loadOlder],
  );

  // Short threads don't overflow the viewport, so there is no scrollbar and
  // no scroll event to trigger pagination — pull older rounds until the
  // thread fills the screen (or history runs out).
  useEffect(() => {
    const el = scroller.current;
    if (!el || loadingOlder || !detail?.hasMoreMessages) return;
    if (el.scrollHeight <= el.clientHeight + 1) void loadOlder();
  }, [detail?.hasMoreMessages, detail?.messages.length, loadingOlder, loadOlder]);

  const answer = useCallback(
    (askId: string, answers: Array<string | string[]>) => {
      socket.send({ type: "answer", sessionId, askId, answers });
      // Clear immediately instead of waiting for the ask_resolved echo — a fresh
      // ask_user frame re-opens the widget if the agent asks again.
      setAsk(null);
    },
    [sessionId, socket],
  );

  const cancelAsk = useCallback(
    (askId: string) => {
      socket.send({ type: "cancel", sessionId, askId });
      setAsk(null);
    },
    [sessionId, socket],
  );

  // /new and /clear are refused while the session is busy (a run, or a compaction holding it) — say so, don't throw.
  const newThread = useCallback(async () => {
    try {
      await artisanClient.newThread(sessionId);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    void refresh();
  }, [sessionId, refresh]);

  /** /clear — drop prior context by starting a fresh thread (same as /new). */
  const clearThread = useCallback(async () => {
    try {
      await artisanClient.newThread(sessionId);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    void refresh();
  }, [sessionId, refresh]);

  /** /compact. The busy flag is set optimistically here (the RPC is a long call) and owned by the server from the
   *  `compacting` frame on — so it survives switching session and coming back. */
  const compact = useCallback(async () => {
    setCompacting(true);
    compactPendingRef.current = true;
    try {
      await artisanClient.compact(sessionId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      compactPendingRef.current = false;
    }
    void refresh();
  }, [sessionId, refresh]);

  /** Unsend a message: it and everything after it are deleted server-side. */
  const unsend = useCallback(
    async (messageId: string) => {
      try {
        await artisanClient.unsendMessage(sessionId, messageId);
        void refresh();
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [sessionId, refresh],
  );

  const abort = useCallback(async () => {
    // Optimistic: the server clears the steering queue and ends the run; the
    // queue pills and spinner must not wait for the done frame (which may be
    // delayed while a stalled provider stream is torn down).
    setQueue([]);
    try {
      await artisanClient.abort(sessionId);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [sessionId]);

  return {
    detail,
    error,
    running,
    compacting,
    status,
    streamText,
    thinking,
    thinkingTiming,
    toolEvents,
    ask,
    usage,
    queue,
    messages: detail?.messages ?? ([] as MessageInfo[]),
    hasMoreMessages: detail?.hasMoreMessages ?? false,
    loadingOlder,
    loadOlder,
    onScroll,
    scroller,
    send,
    removeQueued,
    sendQueueNow,
    unsend,
    answer,
    cancelAsk,
    newThread,
    clearThread,
    compact,
    abort,
    refresh,
  };
}
