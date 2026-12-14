import { TOGGLE_EXPAND_EVENT, announceExpandState } from "./hooks/useExpandToggle.js";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Sparkles, Scissors, Paperclip, Undo2 } from "lucide-react";
import { Markdown, ThinkingState, IconButton, Button, Input } from "@twodb/blocks";
import { toolToNode, thinkingToNode, liveToolToNode, type ToolCallMeta, type ThinkingMeta } from "./trace.js";
import { useSessionChat, thinkingTimingFor } from "./hooks/useSessionChat.js";
import { useComposerDraft, useComposerHistory } from "./hooks/useComposerDraft.js";
import { useCatalog } from "../shell/hooks/useCatalog.js";
import { ChatShell, ChatThread, ChatThreadRow, ChatThreadHeader } from "./partials/ChatShell.js";
import { ChatHeader, ChatHeaderTitle, ChatHeaderStatus, ChatHeaderActions, ChatHeaderAction } from "./partials/ChatHeader.js";
import { ChatFooter, ChatFooterNotice, ChatReconnecting, ChatStatusBar } from "./partials/ChatFooter.js";
import { AttachmentChips, MentionPopup, MessageAttachments, QueuePills, type SentAttachment } from "./partials/ChatAttachments.js";
import { fuzzyFilter } from "../../lib/fuzzy.js";
import { useDirectoryFiles, useSkills } from "./hooks/useDirectoryFiles.js";
import { BUILTIN_COMMANDS, filterCommands, SlashPopup, useSlashCommands } from "./partials/SlashCommands.js";
import { useWorkspaceWs } from "../../lib/workspace-ws.js";
import { SquareDashed } from "lucide-react";
import {
  ChatComposer,
  ChatComposerRichInput,
  type InlineToken,
  ChatComposerActions,
  ChatComposerSpacer,
  ChatComposerSend,
  ChatComposerStop,
} from "./partials/ChatComposer.js";
import { ChatUsage, ChatUsageStat, ChatUsageContext, ChatUsageSpacer } from "./partials/ChatUsage.js";
import { ChatMessage } from "./partials/ChatMessage.js";
import { ChatProgress } from "./partials/ChatProgress.js";
import { AskWidget } from "./partials/AskWidget.js";
import { ErrorBoundary } from "../../components/ErrorBoundary.js";
import { ModelPicker, type ModelProvider, type ModelEntry, type TraceNode } from "@twodb/blocks";
import { artisanClient, rpc, type UploadedAttachment } from "../../lib/decode-client.js";

/** Legacy token formatting: 1.2k / 3.4M (never raw thousands). */
function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/** Stable wrappers so the transcript map doesn't create new component types
 *  each render (which would remount blocks and drop their expansion state). */
const AssistantMarkdown = memo((p: { text: string }) => (
  <ChatMessage variant="assistant">
    <Markdown text={p.text} />
  </ChatMessage>
));
const AssistantError = memo((p: { text: string }) => (
  <ChatMessage variant="assistant">
    <p className="text-destructive">{p.text}</p>
  </ChatMessage>
));
const UserMarkdown = memo((p: { text: string }) => (
  <ChatMessage variant="user">
    <Markdown text={p.text} />
  </ChatMessage>
));

/** Structural equality for trace nodes: the transcript is regrouped on every frame, so identity can't be relied on. */
function nodesEqual(a: TraceNode[], b: TraceNode[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as Record<string, unknown>;
    const y = b[i] as Record<string, unknown>;
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    for (const k of keys) {
      if (Object.is(x[k], y[k])) continue;
      if (typeof x[k] === "object" && typeof y[k] === "object" && JSON.stringify(x[k]) === JSON.stringify(y[k])) continue;
      return false;
    }
  }
  return true;
}

/** Open state is remembered under `stateId` (blocks library), so a section the user opened stays open across re-renders,
 *  the live → saved hand-over and re-keyed rows. Memoised: re-renders only when the nodes really changed. */
const PersistedTrace = memo(
  (p: { nodes: TraceNode[]; stateId: string; forceExpanded?: boolean }) => (
    <ThinkingState nodes={p.nodes} autoPlay={false} stateId={p.stateId} forceExpanded={p.forceExpanded} />
  ),
  (a, b) => a.stateId === b.stateId && a.forceExpanded === b.forceExpanded && nodesEqual(a.nodes, b.nodes),
);

type ChatMsg = ReturnType<typeof useSessionChat>["messages"][number];
type LiveTool = ReturnType<typeof useSessionChat>["toolEvents"][number];
type ThreadItem =
  | { key: string; kind: "user"; m: ChatMsg }
  | { key: string; kind: "note"; m: ChatMsg }
  | { key: string; kind: "assistant"; traceId: string; trace: TraceNode[]; text: string; error: boolean };

/**
 * Persisted rounds are one message each. A round with tool calls but no text
 * would otherwise render its own "Worked" block; fold consecutive text-less
 * assistant rounds into one trace, closed out by the next message that has text
 * (or by a user/system message, or the end of the transcript).
 */
function groupThread(messages: ChatMsg[], live: Map<string, LiveTool>): ThreadItem[] {
  const items: ThreadItem[] = [];
  let pending: TraceNode[] = [];
  let pendingKey = "";
  const flush = () => {
    if (pending.length > 0) items.push({ key: `a-${pendingKey}`, kind: "assistant", traceId: `trace-${pendingKey}`, trace: pending, text: "", error: false });
    pending = [];
    pendingKey = "";
  };
  for (const m of messages) {
    if (m.role === "user") {
      flush();
      items.push({ key: m.id, kind: "user", m });
    } else if (m.role === "compaction" || m.role === "system") {
      flush();
      items.push({ key: m.id, kind: "note", m });
    } else {
      const calls = (m.meta?.toolCalls as ToolCallMeta[] | undefined) ?? [];
      const thinking = (m.meta?.thinking as ThinkingMeta[] | undefined) ?? [];
      // Real duration: server durationMs, else the client-measured span, else model timing — never a default.
      const measured = thinkingTimingFor(m.id);
      const timing = {
        firstTokenAt: m.meta?.firstTokenAt as number | null | undefined,
        modelEndedAt: m.meta?.modelEndedAt as number | null | undefined,
        hasContent: !!m.content,
      };
      const nodes: TraceNode[] = [
        ...thinking
          .filter((t) => t.text?.trim())
          .map((t, ti) =>
            thinkingToNode(
              { ...t, id: `think-${m.id}-${ti}`, startedAt: t.startedAt ?? measured?.startedAt, endedAt: t.endedAt ?? measured?.endedAt },
              false,
              timing,
            ),
          ),
        // A tool still running is not finished in the saved row yet — show its live state in place.
        ...calls.map((tc) => {
          const ev = tc.output == null && tc.ok == null ? live.get(tc.id) : undefined;
          return ev ? liveToolToNode(ev) : toolToNode(tc);
        }),
      ];
      if (!pendingKey) pendingKey = m.id;
      pending.push(...nodes);
      if (m.content) {
        // Key by the group's FIRST message so the row keeps its identity as text-less rounds fold into it.
        items.push({ key: `a-${pendingKey}`, kind: "assistant", traceId: `trace-${pendingKey}`, trace: pending, text: m.content, error: !!m.meta?.error });
        pending = [];
        pendingKey = "";
      }
    }
  }
  flush();
  return items;
}

/** Context chars → tokens estimate → % of the model's window. */
function contextPercent(usage: { contextTokens?: number } | null, contextWindow: number | null): number | null {
  if (!usage?.contextTokens || !contextWindow) return null;
  return Math.min(100, Math.round((usage.contextTokens / contextWindow) * 100));
}

/**
 * Legacy-style chat: centered transcript (user = right-shifted tinted
 * bubble, assistant = open text), bordered composer with Stop/Send, and a
 * usage status bar (↑ ↓ ⚡ + context ring + model picker).
 */
export function ChatView(props: { sessionId: string; noHeader?: boolean }) {
  const chat = useSessionChat(props.sessionId);
  const { connected } = useWorkspaceWs();
  const catalog = useCatalog();
  // Unsent text is kept per session in sessionStorage: switching session (or reloading) brings it back.
  const [draft, setDraft] = useComposerDraft(props.sessionId);
  const draftRef = useRef<HTMLTextAreaElement | null>(null);
  const history = useComposerHistory(props.sessionId, (text) => {
    setDraft(text);
    // Caret at the end, so the next ↓ still has "no line below" and keeps walking the history.
    requestAnimationFrame(() => {
      const el = draftRef.current;
      if (el) el.setSelectionRange(text.length, text.length);
    });
  });
  const [tokPerSec, setTokPerSec] = useState<number | null>(null);
  /** Cmd/Ctrl+O → 1 = expand all, 0 = collapse all, null = manual per-block. */
  const [expandAll, setExpandAll] = useState<null | 1 | 0>(null);

  const liveDeltaRef = useRef({ count: 0, startedAt: 0 });
  const [mentionIndex, setMentionIndex] = useState(0);
  const files = useDirectoryFiles(props.sessionId);
  const detail = chat.detail;
  /** Seed the recall history once per session from the transcript, so ↑ works on a first visit too. */
  const seededHistoryRef = useRef(false);
  const [attachments, setAttachments] = useState<Array<{ path: string; uploaded?: boolean; name?: string; pdf?: UploadedAttachment }>>([]);
  const [skillContent, setSkillContent] = useState<Record<string, string>>({});
  const [slashIndex, setSlashIndex] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const skills = useSkills(props.sessionId);
  const slashCommands = useSlashCommands(skills);

  useEffect(() => {
    // The draft is restored per session by useComposerDraft — never cleared here.
    setAttachments([]);
    setSkillContent({});
    seededHistoryRef.current = false;
    history.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.sessionId]);

  useEffect(() => {
    if (seededHistoryRef.current || chat.messages.length === 0) return;
    seededHistoryRef.current = true;
    // What the user typed, not the expansion: drop the attachment/skill blocks appended on send.
    history.seed(
      chat.messages
        .filter((m) => m.role === "user" && !m.meta?.system)
        .map((m) => m.content.split("\n\n--- ")[0] ?? "")
        .filter((t) => t.trim().length > 0 && !t.includes("<skill ")),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.messages.length]);

  // Trailing `@query` (null when the composer isn't mentioning).
  const mentionQuery = (() => {
    const m = /(?:^|\s)@(\S*)$/.exec(draft);
    return m ? m[1] : null;
  })();
  const mentionMatches = mentionQuery === null ? [] : fuzzyFilter(files, mentionQuery, (f) => f, 8);

  // Trailing `/query` (null when not slashing) — but not when mentioning (@ wins).
  const slashQuery = (() => {
    if (mentionQuery !== null) return null;
    const m = /(?:^|\s)\/(\S*)$/.exec(draft);
    return m ? m[1] : null;
  })();
  const slashMatches = slashQuery === null ? [] : filterCommands(slashCommands, slashQuery);

  // A picked mention stays in the text as `@path ` (highlighted) — the agent reads it from there.
  const pickMention = (index: number) => {
    const path = mentionMatches[index];
    if (!path) return;
    setDraft(draft.replace(/(^|\s)@\S*$/, `$1@${path} `));
    setMentionIndex(0);
  };

  // A picked command / skill stays in the text as `/name ` (highlighted); it takes effect on send.
  const pickSlash = (index: number) => {
    const item = slashMatches[index];
    if (!item) return;
    setDraft(draft.replace(/(^|\s)\/\S*$/, `$1/${item.label} `));
    setSlashIndex(0);
  };

  const commandNames = useMemo(() => new Set(BUILTIN_COMMANDS.map((c) => c.label)), []);
  const skillByName = useMemo(() => new Map(skills.map((s) => [s.name, s])), [skills]);
  const fileSet = useMemo(() => new Set(files), [files]);
  const tokens = useMemo<InlineToken[]>(
    () => [
      { test: (t) => t.startsWith("@") && fileSet.has(t.slice(1)), className: "bg-surface-muted ring-1 ring-outline" },
      { test: (t) => t.startsWith("/") && (commandNames.has(t.slice(1)) || skillByName.has(t.slice(1))), className: "bg-primary/15 ring-1 ring-primary/30" },
    ],
    [fileSet, commandNames, skillByName],
  );

  const onPickFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(list)) {
        // Everything goes through the server, which sniffs the real type: PDFs, images, audio and video reach the model
        // natively, Office files are converted to PDF, text files become document blocks, binaries are rejected.
        const guess =
          /^image\//.test(file.type) || /\.(png|jpe?g|gif|webp)$/i.test(file.name)
            ? "image"
            : /^audio\//.test(file.type) || /\.(mp3|wav|ogg|flac|m4a)$/i.test(file.name)
              ? "audio"
              : /^video\//.test(file.type) || /\.(mp4|mov|webm|mkv)$/i.test(file.name)
                ? "video"
                : null;
        if (guess && !modelCan(guess)) {
          // Skip the upload entirely and tell the user why.
          setUploadNotice(
            `${modelInfo?.name ?? "The selected model"} doesn't support ${guess === "image" ? "images" : guess} — "${file.name}" was not attached. Switch to a model that does to send it.`,
          );
          continue;
        }
        try {
          const up = await artisanClient.uploadAttachmentToS3(props.sessionId, file);
          setAttachments((prev) => [...prev, { path: `s3:${up.key}`, uploaded: true, name: up.name, pdf: up }]);
        } catch (e) {
          // Any failure (rejected type, storage down, network) is shown — never swallowed.
          setUploadNotice(`"${file.name}" was not attached. ${(e as Error).message}`);
        }
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const submit = () => {
    if (mentionQuery !== null && mentionMatches.length > 0) {
      pickMention(mentionIndex);
      return;
    }
    if (slashQuery !== null && slashMatches.length > 0) {
      pickSlash(slashIndex);
      return;
    }
    let text = draft.trim();
    // Built-in commands run instead of sending: `/compact`, `/clear`, `/new`.
    const cmd = /^\/(compact|clear|new)(?:\s|$)/.exec(text);
    if (cmd) {
      setDraft("");
      history.push(text);
      if (cmd[1] === "compact") void chat.compact();
      else if (cmd[1] === "clear") void chat.clearThread();
      else void chat.newThread();
      return;
    }
    // Skill tokens expand to <skill> blocks in the message, like the legacy composer.
    text = text.replace(/(^|\s)\/([\w][\w.-]*)/g, (m, lead: string, name: string) => {
      const skill = skillByName.get(name);
      return skill?.content ? `${lead}<skill name="${name}">\n${skill.content.slice(0, 20_000)}\n</skill>` : m;
    });
    if (!text && attachments.length === 0) return;
    // Resolve attachment bodies: uploaded files read from disk, skills from cached content.
    void (async () => {
      const pdfs = attachments.flatMap((a) => (a.pdf ? [a.pdf] : []));
      const blocks = await Promise.all(
        attachments
          .filter((a) => !a.pdf)
          .map(async (a) => {
            if (a.path.startsWith("skill:")) {
              return `--- ${a.path.slice(6)} (skill) ---\n${(skillContent[a.path] ?? "").slice(0, 20_000)}`;
            }
            const content = a.uploaded
              ? await rpc<{ content?: string }>("files.read", { path: a.path })
                  .catch(() => ({ content: "" }))
                  .then((d: { content?: string }) => d.content ?? "")
                  .catch(() => "")
              : await rpc<{ content?: string }>("sessions.files.get", { id: props.sessionId, path: a.path })
                  .catch(() => ({ content: "" }))
                  .then((d: { content?: string }) => d.content ?? "")
                  .catch(() => "");
            return `--- ${a.uploaded ? a.name : a.path} ---\n${content.slice(0, 20_000)}`;
          }),
      );
      const body = blocks.length ? `${text}\n\n${blocks.join("\n\n")}` : text;
      history.push(text);
      setDraft("");
      setAttachments([]);
      setUploadNotice(null);
      setSkillContent({});
      void chat.send(body, pdfs);
    })();
  };

  const plan = detail?.plan ?? null;

  // Tool calls already saved on a message render there (in order, with that round);
  // the live block only shows calls the transcript hasn't caught up with yet.
  const liveById = useMemo(() => new Map(chat.toolEvents.map((t) => [t.id, t])), [chat.toolEvents]);
  const savedToolIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of chat.messages) for (const tc of (m.meta?.toolCalls as ToolCallMeta[] | undefined) ?? []) ids.add(tc.id);
    return ids;
  }, [chat.messages]);
  const pendingTools = useMemo(() => chat.toolEvents.filter((t) => !savedToolIds.has(t.id)), [chat.toolEvents, savedToolIds]);

  const thread = useMemo(() => groupThread(chat.messages, liveById), [chat.messages, liveById]);

  // Live reasoning node: id is stable across deltas; ticks its own timer while streaming, freezes at the measured span once
  // the first answer token / tool call arrives.
  const liveThinkingNode = useMemo<TraceNode | null>(() => {
    if (!chat.thinking) return null;
    const t = chat.thinkingTiming;
    const stillThinking = !t || t.endedAt === null;
    const ms = t ? (t.endedAt ?? Date.now()) - t.startedAt : undefined;
    return thinkingToNode(
      { text: chat.thinking, id: "think-live", startedAt: t?.startedAt, endedAt: t?.endedAt },
      stillThinking,
      undefined,
      ms !== undefined ? t!.startedAt + ms : undefined,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.thinking, chat.thinkingTiming]);
  const liveNodes = useMemo<TraceNode[]>(
    () => [...(liveThinkingNode ? [liveThinkingNode] : []), ...pendingTools.map((t) => liveToolToNode(t))],
    [liveThinkingNode, pendingTools],
  );

  // Group models into providers for the picker.
  const providers = useMemo<ModelProvider[]>(() => {
    const byConn = new Map<string, ModelEntry[]>();
    for (const m of catalog.models) {
      const list = byConn.get(m.connection) ?? [];
      list.push({
        id: m.id,
        label: m.name,
        context: m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : undefined,
        triggerLabel: m.id,
        thinking: m.thinking,
        thinkingLevels: m.thinkingLevel?.length ? m.thinkingLevel : undefined,
      });
      byConn.set(m.connection, list);
    }
    return [...byConn.entries()].map(([name, models]) => ({ id: name, title: name, models }));
  }, [catalog.models]);

  const modelInfo = catalog.models.find((m) => m.id === detail?.model);
  // Unknown modalities (uncatalogued model) count as supported — the server re-checks.
  const modelCan = (kind: "image" | "audio" | "video") => {
    const mods = modelInfo?.inputModalities ?? [];
    return kind === "image" ? mods.length === 0 || mods.includes("image") : mods.includes(kind);
  };
  const ctxPct = contextPercent(chat.usage, modelInfo?.contextWindow ?? null);
  const cacheHit = chat.usage && chat.usage.inputTokens > 0 ? `${Math.round((chat.usage.cachedTokens / chat.usage.inputTokens) * 100)}%` : "—";

  // App-wide O / Cmd/Ctrl+O (wired in App.tsx) → toggle expand/collapse all thinking/tool blocks.
  useEffect(() => {
    const onToggle = () => setExpandAll((prev) => (prev === 1 ? 0 : 1));
    window.addEventListener(TOGGLE_EXPAND_EVENT, onToggle);
    return () => window.removeEventListener(TOGGLE_EXPAND_EVENT, onToggle);
  }, []);
  // Keep the header button's icon in sync.
  useEffect(() => {
    announceExpandState(expandAll === 1);
    return () => announceExpandState(false);
  }, [expandAll]);

  // Generation speed: token/400ms window, reset on run start (legacy code-chat usage bar).
  useEffect(() => {
    if (chat.streamText && chat.running) {
      if (liveDeltaRef.current.count === 0) liveDeltaRef.current.startedAt = Date.now();
      liveDeltaRef.current.count += 1;
      const elapsed = Date.now() - liveDeltaRef.current.startedAt;
      if (elapsed > 400) setTokPerSec(Math.round((liveDeltaRef.current.count / elapsed) * 1000 * 10) / 10);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.streamText]);
  useEffect(() => {
    if (!chat.running) {
      setTokPerSec(null);
      liveDeltaRef.current.count = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.running]);

  return (
    <ChatShell>
      {props.noHeader ? null : (
        <ChatHeader>
          <ChatHeaderTitle title={detail?.title ?? props.sessionId.slice(-8)} sub={detail ? `${detail.runner}:${detail.directory}` : undefined} />
          {chat.running ? (
            <span className="ml-2 flex items-center gap-1.5 text-xs text-ink-muted">
              <span className="size-1.5 animate-pulse rounded-full bg-success" />
              running
            </span>
          ) : null}
          <ChatHeaderActions>
            <ChatHeaderAction icon={<Sparkles className="size-3.5" />} label="New thread (/new)" onClick={() => void chat.newThread()} />
            <ChatHeaderAction icon={<Scissors className="size-3.5" />} label="Compact context (/compact)" onClick={() => void chat.compact()} />
          </ChatHeaderActions>
        </ChatHeader>
      )}

      <ChatThread className="overflow-y-auto" ref={chat.scroller} onScroll={chat.onScroll}>
        {chat.hasMoreMessages || chat.loadingOlder ? (
          <div className="flex justify-center">
            <Button type="button" variant="quiet" size="xs" onClick={() => void chat.loadOlder()} disabled={chat.loadingOlder}>
              {chat.loadingOlder ? "Loading earlier messages…" : "Load earlier messages"}
            </Button>
          </div>
        ) : null}
        {thread.map((it) => (
          <ChatThreadRow key={it.key}>
            {it.kind === "user" ? (
              <div className="group/msg relative">
                <UserMarkdown text={it.m.content} />
                <MessageAttachments sessionId={props.sessionId} items={(it.m.meta?.attachments as SentAttachment[] | undefined) ?? []} />
                {!chat.running ? (
                  <IconButton label="Unsend — delete this message and everything after it" size="sm"
                    onClick={() => {
                      if (window.confirm("Unsend this message? It and everything after it will be deleted.")) void chat.unsend(it.m.id);
                    }} className="opacity-0 transition-opacity group-hover/msg:opacity-100">
<Undo2 />
</IconButton>
                ) : null}
              </div>
            ) : it.kind === "note" ? (
              it.m.role === "compaction" ? (
                <div className="my-2 rounded-md border border-outline bg-surface-muted/40 px-3 py-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
                    <Scissors className="size-3" />
                    Context compacted — summary of the conversation so far
                  </div>
                  <div className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap text-[12px] text-ink-muted/90">{it.m.content}</div>
                </div>
              ) : (
                <ChatThreadHeader>
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="size-3" />
                    {it.m.content.slice(0, 240)}
                  </span>
                </ChatThreadHeader>
              )
            ) : (
              <>
                {it.trace.length > 0 ? (
                  <PersistedTrace nodes={it.trace} stateId={it.traceId} forceExpanded={expandAll === null ? undefined : expandAll === 1} />
                ) : null}
                {it.text ? it.error ? <AssistantError text={it.text} /> : <AssistantMarkdown text={it.text} /> : null}
              </>
            )}
          </ChatThreadRow>
        ))}

        {/* live run: thinking, tools, streaming text */}
        {chat.running || chat.compacting || pendingTools.length > 0 || chat.streamText ? (
          <ChatThreadRow>
            {chat.compacting ? <ChatProgress>compacting context…</ChatProgress> : null}
            {chat.thinking || pendingTools.length > 0 ? (
              <ThinkingState
                autoPlay={false}
                working
                stateId="live"
                defaultExpanded
                forceExpanded={expandAll === null ? undefined : expandAll === 1}
                workingLabel={pendingTools.length > 0 ? "Working…" : "Thinking…"}
                nodes={liveNodes}
              />
            ) : null}
            {chat.streamText ? (
              <ChatMessage variant="assistant">
                <Markdown text={chat.streamText} />
                <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-ink align-middle" />
              </ChatMessage>
            ) : null}
            {chat.running && !chat.compacting && !chat.streamText ? <ChatProgress look={{ state: "reasoning" }}>thinking</ChatProgress> : null}
            {chat.status && !chat.compacting ? <ChatProgress look={{}}>{chat.status}</ChatProgress> : null}
          </ChatThreadRow>
        ) : null}
      </ChatThread>

      <ChatFooter>
        {uploadNotice ? (
          <ChatFooterNotice>
            {uploadNotice}{" "}
            <Button type="button" variant="link" size="xs" onClick={() => setUploadNotice(null)}>
              Dismiss
            </Button>
          </ChatFooterNotice>
        ) : null}
        {chat.error ? <ChatFooterNotice>{chat.error}</ChatFooterNotice> : null}
        {!connected ? <ChatReconnecting /> : null}
        <QueuePills items={chat.queue} onRemove={chat.removeQueued} onSendNow={chat.sendQueueNow} />
        {chat.ask ? (
          // Boundary: a malformed ask payload must not take the whole chat
          // down — the composer survives and the widget can retry.
          <ErrorBoundary name="Question dialog">
            <AskWidget
              questions={chat.ask.questions}
              onAnswer={(answers) => chat.answer(chat.ask!.askId, answers)}
              onCancel={() => chat.cancelAsk(chat.ask!.askId)}
            />
          </ErrorBoundary>
        ) : (
          <ChatComposer busy={chat.running || chat.compacting}>
            <MentionPopup
              query={mentionQuery ?? "\u0000"}
              files={mentionQuery === null ? [] : files}
              activeIndex={mentionIndex}
              onPick={pickMention}
              onHover={setMentionIndex}
            />
            <SlashPopup
              query={slashQuery ?? ""}
              items={slashQuery === null ? [] : slashCommands}
              activeIndex={slashIndex}
              onPick={pickSlash}
              onHover={setSlashIndex}
            />
            <AttachmentChips items={attachments} onRemove={(p) => setAttachments((prev) => prev.filter((x) => x.path !== p))} />
            <ChatComposerRichInput
              ref={draftRef}
              tokens={tokens}
              value={draft}
              placeholder={detail ? `Message ${detail.title}…  (@ file, / command)` : "Message…"}
              onChange={(e) => {
                setDraft(e.target.value);
                setMentionIndex(0);
                setSlashIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && slashMatches.length > 0) {
                  e.preventDefault();
                  setSlashIndex((i) => (i + 1) % slashMatches.length);
                  return;
                }
                if (e.key === "ArrowUp" && slashMatches.length > 0) {
                  e.preventDefault();
                  setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                  return;
                }
                if ((e.key === "Tab" || e.key === "Enter") && slashQuery !== null && slashMatches.length > 0 && !e.shiftKey) {
                  e.preventDefault();
                  pickSlash(slashIndex);
                  return;
                }
                if (e.key === "ArrowDown" && mentionMatches.length > 0) {
                  e.preventDefault();
                  setMentionIndex((i) => (i + 1) % mentionMatches.length);
                  return;
                }
                if (e.key === "ArrowUp" && mentionMatches.length > 0) {
                  e.preventDefault();
                  setMentionIndex((i) => (i - 1 + mentionMatches.length) % mentionMatches.length);
                  return;
                }
                if (e.key === "Tab" && mentionQuery !== null && mentionMatches.length > 0) {
                  e.preventDefault();
                  pickMention(mentionIndex);
                  return;
                }
                // Terminal-style recall: ↑ with no line above the caret loads the previous message,
                // ↓ with no line below loads the next one (and finally the draft you were typing).
                if (e.key === "ArrowUp" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && mentionMatches.length === 0 && slashMatches.length === 0) {
                  const el = e.currentTarget;
                  if (history.prev(el.value, el.selectionStart)) {
                    e.preventDefault();
                    return;
                  }
                }
                if (e.key === "ArrowDown" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && mentionMatches.length === 0 && slashMatches.length === 0) {
                  const el = e.currentTarget;
                  if (history.next(el.value, el.selectionEnd)) {
                    e.preventDefault();
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
                if (e.key === "Escape" && chat.running) void chat.abort();
              }}
            />
            <ChatComposerActions>
              <Input ref={fileInputRef} type="file" multiple hidden onChange={(e) => void onPickFiles(e.target.files)} />
              <IconButton
                label="Attach files"
                data-slot="chat-attach"
                disabled={uploading}
                size="lg"
                onClick={() => fileInputRef.current?.click()}
              >
                <Paperclip />
              </IconButton>
              <ChatComposerSpacer />
              {chat.running ? <ChatComposerStop onClick={() => void chat.abort()} /> : null}
              <ChatComposerSend
                disabled={!draft.trim() && attachments.length === 0}
                aria-label={chat.running || chat.compacting ? "Queue message" : "Send"}
                onClick={submit}
              />
            </ChatComposerActions>
          </ChatComposer>
        )}

        <ChatStatusBar>
          <ChatUsage>
            <ChatUsageStat className="hidden md:inline" title="Input tokens (incl. cached)">
              ↑ {fmtTokens(chat.usage?.inputTokens ?? 0)}
            </ChatUsageStat>
            <ChatUsageStat className="hidden md:inline" title="Output tokens">
              ↓ {fmtTokens(chat.usage?.outputTokens ?? 0)}
            </ChatUsageStat>
            <ChatUsageStat className="hidden md:inline" title="Cache hit — cached input / total input">
              ⚡ {cacheHit}
            </ChatUsageStat>
            <ChatUsageContext
              percent={ctxPct}
              label={
                chat.usage?.contextTokens
                  ? `${fmtTokens(chat.usage.contextTokens)}${modelInfo?.contextWindow ? ` / ${fmtTokens(modelInfo.contextWindow)}` : ""}`
                  : "context —"
              }
              title="Size of the latest request vs the model's context window"
              breakdown={[
                { label: "in context now", value: fmtTokens(chat.usage?.contextTokens ?? 0) },
                { label: "input (total)", value: fmtTokens(chat.usage?.inputTokens ?? 0) },
                { label: "cached", value: fmtTokens(chat.usage?.cachedTokens ?? 0) },
                { label: "output", value: fmtTokens(chat.usage?.outputTokens ?? 0) },
                { label: "model calls", value: String(chat.usage?.calls ?? 0) },
                { label: "cache hit", value: cacheHit },
                { label: "speed", value: tokPerSec !== null ? `${tokPerSec} tok/s` : "—" },
                { label: "cost", value: chat.usage?.costUsd != null ? `$${chat.usage.costUsd.toFixed(4)}` : "—" },
              ]}
            />
            <ChatUsageSpacer />
            <IconButton label="Open terminal" size="sm"
              data-slot="terminal-toggle"
              onClick={() => window.dispatchEvent(new CustomEvent("artisan:open-tab", { detail: "terminal" }))}>
<SquareDashed />
</IconButton>
            {providers.length > 0 && detail ? (
              <ModelPicker
                providers={providers}
                value={detail.model}
                thinkingLevel={detail.thinkingLevel ?? undefined}
                onChange={(id) => {
                  void artisanClient.updateSession(detail.id, { model: id }).then(() => chat.refresh());
                }}
                onThinkingChange={(level) => {
                  void artisanClient.updateSession(detail.id, { thinkingLevel: level }).then(() => chat.refresh());
                }}
              />
            ) : null}
          </ChatUsage>
          <div data-slot="chat-metrics" className="hidden flex-wrap items-center md:flex gap-x-4 gap-y-1 px-1 text-sm text-ink-muted">
            <ChatUsageStat title="Generation speed">Speed {tokPerSec !== null ? `${tokPerSec} tok/s` : "—"}</ChatUsageStat>
            <ChatUsageStat title="Session cost">Cost {chat.usage?.costUsd != null ? `$${chat.usage.costUsd.toFixed(4)}` : "—"}</ChatUsageStat>
          </div>
        </ChatStatusBar>
      </ChatFooter>
    </ChatShell>
  );
}
