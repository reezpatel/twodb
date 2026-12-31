import {
  ArrowUp,
  ArrowUpRight,
  Brain,
  Copy,
  Ellipsis,
  LayoutDashboard,
  MessageCircle,
  MessageSquareText,
  Paperclip,
  Pencil,
  Reply,
  SendHorizontal,
  Settings,
  Square,
  Trash2,
  User,
  UsersRound,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Banner,
  BubbleButton,
  BubbleButtons,
  Button,
  ChatDivider,
  Composer,
  ComposerPlace,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropZone,
  EmptyState,
  FileCard,
  FilePicker,
  IconButton,
  Markdown,
  MediaGrid,
  MediaViewer,
  MessageBubble,
  MessageScroller,
  QuoteBox,
  SentTicks,
  Stack,
  Text,
  TypingLine,
  useLargeViewport,
  type ComposerOffer,
  type SentState,
} from "../../src";
import { multiQuestionMessage, pictures, references, root, simpleQuestionMessage } from "./mock";
import { AskForm, modelLabel } from "./show";
import { useMembrain } from "./store";
import type { ImageAttachment, MessageButton, NoraMessage } from "./types";

const STARTERS = [
  "What needs my attention today?",
  "Show my open tickets as a surface",
  "What can you do for me?",
];

const TICKS: Record<NoraMessage["state"], SentState> = {
  sending: "waiting",
  waiting: "sent",
  taken: "read",
  failed: "failed",
  refused: "failed",
};

const REF_ICONS = {
  person: <User />,
  niri: <UsersRound />,
  surface: <LayoutDashboard />,
};

function extraMessages(state: string | null): NoraMessage[] {
  if (state === "question-simple") return [simpleQuestionMessage];
  if (state === "question-multi") return [multiQuestionMessage];
  if (state === "waiting") {
    return [
      {
        id: "m-wait",
        number: 22,
        nora: false,
        day: "Today",
        time: "09:24",
        fullTime: "Today, 09:24",
        text: "Also check whether any EU customers were impacted by the latency spike.",
        state: "waiting",
      },
    ];
  }
  if (state === "stopped") {
    return [
      {
        id: "m-stopped",
        number: 22,
        nora: false,
        day: "Today",
        time: "09:25",
        fullTime: "Today, 09:25",
        text: "Summarize the p95 latency spike for the release notes.",
        state: "waiting",
      },
    ];
  }
  if (state === "failed") {
    return [
      {
        id: "m-failed",
        number: 22,
        nora: true,
        day: "Today",
        time: "09:24",
        fullTime: "Today, 09:24",
        text: "I could not reach the model provider after two retries.",
        state: "failed",
      },
      {
        id: "m-refused",
        number: 23,
        nora: false,
        day: "Today",
        time: "09:25",
        fullTime: "Today, 09:25",
        text: "Draft a brief update for Maya about the 10% rollout.",
        state: "refused",
        why: "Could not send while offline.",
      },
    ];
  }
  return [];
}

export function NoraHeaderActions() {
  const { state, noraStatus, preference, openBeside, stopNora, go } = useMembrain();
  const large = useLargeViewport();
  const working = state === "working" || state === "waiting" || noraStatus === "working";
  const waiting = state === "question-simple" || state === "question-multi" || noraStatus === "waiting";
  return (
    <>
      {large ? (
        <Button size="xs" variant="ghost" onClick={() => go(`${root}/settings/nora`)}>
          {modelLabel(preference.model)}
        </Button>
      ) : null}
      {working ? (
        <Button size="xs" variant="secondary" onClick={() => openBeside({ kind: "thinking", id: "now" })}>
          <Brain /> {large ? "Show thinking" : "Thinking"}
        </Button>
      ) : null}
      {working || waiting ? (
        <Button size="xs" variant="outlineDanger" onClick={stopNora}>
          <Square /> Stop
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="Nora options" size={large ? "md" : "lg"}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          <DropdownMenuItem onSelect={() => openBeside({ kind: "thinking", id: "t-m5" })}>
            <Brain /> Latest thinking
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => go(`${root}/settings/nora`)}>
            <Settings /> Model &amp; instructions
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go(`${root}/settings/machine`)}>
            <Settings /> Command machine
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go(`${root}/settings/tools`)}>
            <Settings /> Plugin tools
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export function NoraPage() {
  const {
    state,
    query,
    messages,
    noraStatus,
    noraAbout,
    draft,
    setDraft,
    sendToNora,
    stopNora,
    answerNora,
    openBeside,
    go,
    setQuery,
    toast,
  } = useMembrain();

  const field = useRef<HTMLTextAreaElement>(null);
  const [marked, setMarked] = useState<string>();
  const [goTo, setGoTo] = useState<{ key: string; where: "center" | "top"; turn: number }>({ key: "end", where: "top", turn: 1 });
  const [viewer, setViewer] = useState<{ message: NoraMessage; index: number }>();

  const working = state === "working" || state === "waiting" || noraStatus === "working";
  const stopped = state === "stopped" || noraStatus === "stopped";
  const shownMessages = useMemo(
    () => (state === "empty" || state === "loading" ? [] : [...messages, ...extraMessages(state)]),
    [messages, state],
  );
  const openQuestion = useMemo(
    () => shownMessages.findLast((m) => m.question && !m.answers),
    [shownMessages],
  );

  // Sync URL preview states for composer/viewer without mutating store permanently.
  const composeMode = query.get("compose");
  const viewParam = query.get("view");
  useEffect(() => {
    if (viewParam === "checkout") {
      const target = shownMessages.find((m) => m.images?.length);
      if (target) setViewer({ message: target, index: 0 });
    } else {
      setViewer(undefined);
    }
  }, [viewParam, shownMessages]);

  const effectiveDraft = useMemo(() => {
    if (composeMode === "quote" && !draft.quote) {
      return { ...draft, quote: { id: "m5", nora: true, text: "2 release blockers in Tacktick still have no owner (TT-418 mobile checkout overflow…)" } };
    }
    if (composeMode === "edit" && !draft.editingId) {
      return { ...draft, editingId: "m-wait", text: draft.text || "Also check whether any EU customers were impacted by the latency spike." };
    }
    if (composeMode === "prompts" && !draft.text) {
      return { ...draft, text: "/" };
    }
    if (composeMode === "mentions" && !draft.text) {
      return { ...draft, text: "Ask @" };
    }
    if (composeMode === "files" && !draft.images.length) {
      return {
        ...draft,
        images: [
          { ...pictures.checkout, progress: 0.72 },
          { ...pictures.metrics, error: "Upload interrupted" },
        ],
      };
    }
    return draft;
  }, [composeMode, draft]);

  const jumpTo = (id: string) => {
    const found = shownMessages.some((m) => m.id === id);
    if (!found) {
      toast("That message is not in this view.", "error");
      return;
    }
    setGoTo((old) => ({ key: id, where: "center", turn: old.turn + 1 }));
    setMarked(id);
    window.setTimeout(() => setMarked((now) => (now === id ? undefined : now)), 2000);
  };

  const addFiles = (files: File[]) => {
    const items: ImageAttachment[] = files.slice(0, 4).map((f, i) => ({
      id: `up-${Date.now()}-${i}`,
      name: f.name,
      src: pictures.checkout.src,
      size: f.size || 128_000,
    }));
    setDraft({ images: [...draft.images, ...items] });
  };

  // Group entries with day dividers and optional unread divider.
  const rows = useMemo(() => {
    const out: ({ kind: "day"; key: string; label: string } | { kind: "new"; key: string } | { kind: "message"; key: string; message: NoraMessage; first: boolean })[] = [];
    let lastDay = "";
    let lastSide: boolean | undefined;
    for (const m of shownMessages) {
      if (m.day !== lastDay) {
        out.push({ kind: "day", key: `day-${m.day}`, label: m.day });
        lastDay = m.day;
        lastSide = undefined;
      }
      if (state === "unread" && m.id === "m7") {
        out.push({ kind: "new", key: "new" });
        lastSide = undefined;
      }
      out.push({ kind: "message", key: m.id, message: m, first: lastSide !== m.nora });
      lastSide = m.nora;
    }
    return out;
  }, [shownMessages, state]);

  return (
    <Stack fill grow>
      {state === "no-model" ? (
        <Banner
          tone="warning"
          actions={
            <Button size="xs" variant="secondary" onClick={() => go(`${root}/settings/nora`)}>
              Choose a model
            </Button>
          }
        >
          Nora has no model yet. Pick one in Settings to start chatting.
        </Banner>
      ) : null}

      <DropZone onFiles={addFiles} label="Drop images to send to Nora">
        {state === "loading" ? (
          <Stack grow fill align="center" justify="center">
            <Text type="base-muted">Loading conversation…</Text>
          </Stack>
        ) : rows.length ? (
          <MessageScroller
            label="Conversation with Nora"
            before={false}
            after={false}
            onStart={() => {}}
            onEnd={() => {}}
            goTo={goTo}
            onNewest={() => setGoTo((old) => ({ key: "end", where: "top", turn: old.turn + 1 }))}
            news={state === "unread" ? 1 : 0}
          >
            {rows.map((entry) => (
              <Stack key={entry.key} data-key={entry.key}>
                {entry.kind === "day" ? (
                  <Stack align="center" padding="sm">
                    <ChatDivider>{entry.label}</ChatDivider>
                  </Stack>
                ) : entry.kind === "new" ? (
                  <ChatDivider tone="new">New messages</ChatDivider>
                ) : (
                  <MessageRow
                    message={entry.message}
                    first={entry.first}
                    marked={marked === entry.key}
                    questionOpen={openQuestion?.id === entry.key}
                    stopped={stopped}
                    onFocusComposer={() => field.current?.focus()}
                    onJump={jumpTo}
                    onViewImage={(index) => setViewer({ message: entry.message, index })}
                  />
                )}
              </Stack>
            ))}
          </MessageScroller>
        ) : (
          <EmptyState
            size="fill"
            icon={<MessageCircle />}
            title="Write to Nora"
            description="Your private assistant in TwoDB. She reaches across your spaces, starts Niris for larger tasks, and builds Glance surfaces for things you revisit."
            action={
              <Stack gap="xs" align="center">
                {STARTERS.map((prompt) => (
                  <Button key={prompt} variant="soft" size="sm" onClick={() => sendToNora(prompt)}>
                    {prompt}
                  </Button>
                ))}
              </Stack>
            }
          />
        )}

        <TypingLine onOpen={working ? () => openBeside({ kind: "thinking", id: "now" }) : undefined}>
          {working ? `Nora is working… (${noraAbout})` : undefined}
        </TypingLine>

        <ComposerPlace wide>
          {openQuestion?.question && !isSimpleQuestion(openQuestion.question) ? (
            <AskForm
              card={openQuestion.question}
              onSubmit={(answers) => answerNora(openQuestion.id, answers)}
              onStop={stopNora}
            />
          ) : (
            <NoraComposer
              field={field}
              draft={effectiveDraft}
              working={working}
              simpleQuestion={openQuestion?.question && isSimpleQuestion(openQuestion.question) ? openQuestion : undefined}
              onSent={() => setGoTo((old) => ({ key: "end", where: "top", turn: old.turn + 1 }))}
            />
          )}
        </ComposerPlace>
      </DropZone>

      {viewer && viewer.message.images ? (
        <MediaViewer
          item={{
            id: viewer.message.images[viewer.index]!.id,
            name: viewer.message.images[viewer.index]!.name,
            kind: "picture",
            src: viewer.message.images[viewer.index]!.src,
          }}
          title={viewer.message.nora ? "Nora" : "You"}
          description={`${viewer.message.fullTime} · ${viewer.message.images[viewer.index]!.name}`}
          onClose={() => {
            setViewer(undefined);
            if (viewParam) setQuery({ view: null });
          }}
          onBefore={viewer.index > 0 ? () => setViewer({ ...viewer, index: viewer.index - 1 }) : undefined}
          onAfter={viewer.index < viewer.message.images.length - 1 ? () => setViewer({ ...viewer, index: viewer.index + 1 }) : undefined}
        />
      ) : null}
    </Stack>
  );
}

function isSimpleQuestion(q: NonNullable<NoraMessage["question"]>) {
  return q.fields.length === 1 && !q.fields[0]!.multiple;
}

function MessageRow({
  message: m,
  first,
  marked,
  questionOpen,
  stopped,
  onFocusComposer,
  onJump,
  onViewImage,
}: {
  message: NoraMessage;
  first: boolean;
  marked: boolean;
  questionOpen: boolean;
  stopped: boolean;
  onFocusComposer: () => void;
  onJump: (id: string) => void;
  onViewImage: (index: number) => void;
}) {
  const {
    setDraft,
    openBeside,
    pressMessageButton,
    answerNora,
    sendWaitingNow,
    removeMessage,
    retryMessage,
    sendToNora,
    toast,
  } = useMembrain();
  const [menu, setMenu] = useState(false);

  const names = useMemo(() => new Map((m.names ?? []).map((n) => [n.id, n])), [m.names]);
  const waits = m.state === "waiting" && !m.nora;
  const interactive = m.state !== "sending" && m.state !== "refused";

  const quote = () => {
    setDraft({
      quote: { id: m.id, nora: m.nora, text: (m.text || m.question?.text || "Image").slice(0, 180) },
      editingId: undefined,
    });
    onFocusComposer();
  };

  const handleButton = (b: MessageButton, index: number) => {
    if (b.does.kind === "open_niri") return openBeside({ kind: "niri", id: b.does.niri });
    if (b.does.kind === "open_surface") return openBeside({ kind: "surface", id: b.does.surface });
    if (b.does.kind === "open") return toast(`Opens ${b.does.address}`, "info");
    if (b.does.kind === "reply") return sendToNora(b.does.text);
    pressMessageButton(m.id, index);
  };

  return (
    <MessageBubble
      label={`${m.nora ? "Nora" : "You"}, ${m.time}`}
      side={m.nora ? "theirs" : "mine"}
      first={first}
      marked={marked}
      tone={m.state === "failed" || m.state === "refused" ? "failed" : "normal"}
      quote={
        m.quote || m.after ? (
          <>
            {m.after ? (
              <QuoteBox name="Result of a Niri" tone="ion" onOpen={() => openBeside({ kind: "niri", id: m.after!.id })}>
                {m.after.name}
              </QuoteBox>
            ) : null}
            {m.quote ? (
              <QuoteBox name={m.quote.nora ? "Nora" : "You"} onOpen={() => onJump(m.quote!.id)}>
                {m.quote.text}
              </QuoteBox>
            ) : null}
          </>
        ) : undefined
      }
      media={
        m.images?.length ? (
          <MediaGrid
            items={m.images.map((img, i) => ({
              id: img.id,
              name: img.name,
              kind: "picture",
              src: img.src,
              onOpen: () => onViewImage(i),
            }))}
            onMore={() => onViewImage(0)}
          />
        ) : undefined
      }
      meta={
        <>
          <time title={m.fullTime}>{m.time}</time>
          {m.nora ? null : <SentTicks state={TICKS[m.state]} />}
        </>
      }
      thread={
        m.state === "refused" ? (
          <>
            <Text as="span" type="danger">{m.why ?? "Not sent."}{" "}</Text>
            <Button size="xs" variant="link" onClick={() => retryMessage(m.id)}>Try again</Button>
            <Button size="xs" variant="link" onClick={() => removeMessage(m.id)}>Throw away</Button>
          </>
        ) : waits && stopped ? (
          <>
            <Text as="span" type="caption">Nora is stopped.{" "}</Text>
            <Button size="xs" variant="link" onClick={() => sendWaitingNow(m.id)}>Send now</Button>
          </>
        ) : waits ? (
          <>
            <Text as="span" type="caption">Waiting for Nora to finish.{" "}</Text>
            <Button size="xs" variant="link" onClick={() => sendWaitingNow(m.id)}>Send now</Button>
          </>
        ) : undefined
      }
      tools={
        interactive ? (
          <>
            <IconButton label="Reply" onClick={quote}><Reply /></IconButton>
            {m.nora && m.steps ? (
              <IconButton label="Show thinking" onClick={() => openBeside({ kind: "thinking", id: m.steps! })}>
                <Brain />
              </IconButton>
            ) : null}
            <DropdownMenu open={menu} onOpenChange={setMenu}>
              <DropdownMenuTrigger asChild>
                <IconButton label="More"><Ellipsis /></IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" collisionPadding={8}>
                <DropdownMenuItem onSelect={quote}><Reply /> Reply</DropdownMenuItem>
                {m.nora && m.steps ? (
                  <DropdownMenuItem onSelect={() => openBeside({ kind: "thinking", id: m.steps! })}>
                    <Brain /> Show thinking
                  </DropdownMenuItem>
                ) : null}
                {m.text ? (
                  <DropdownMenuItem onSelect={() => toast("Copied message")}>
                    <Copy /> Copy
                  </DropdownMenuItem>
                ) : null}
                {waits ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => sendWaitingNow(m.id)}><SendHorizontal /> Send now</DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        setDraft({ editingId: m.id, text: m.text, quote: undefined });
                        window.setTimeout(onFocusComposer, 60);
                      }}
                    >
                      <Pencil /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => removeMessage(m.id)}>
                      <Trash2 /> Remove
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : undefined
      }
      busy={menu}
      onMenu={interactive ? () => setMenu(true) : undefined}
      onSwipe={interactive ? quote : undefined}
    >
      <Stack gap="xs">
        {m.text ? (
          <Markdown
            dialect="chat"
            mention={(id) => names.get(id)?.name}
            opens={(id) => names.get(id)?.kind !== "person"}
            onMention={(id) => {
              const ref = names.get(id);
              if (ref && ref.kind !== "person") openBeside({ kind: ref.kind, id: ref.id });
            }}
          >
            {m.text}
          </Markdown>
        ) : null}

        {m.question ? (
          questionOpen && isSimpleQuestion(m.question) ? (
            <>
              <Text as="div" type="body-bold" wrap="anywhere">{m.question.fields[0]!.text}</Text>
              <BubbleButtons label="Answers">
                {m.question.fields[0]!.options.map((opt) => (
                  <BubbleButton
                    key={opt.value}
                    onPress={() => answerNora(m.id, [{ field: m.question!.fields[0]!.id, chosen: [opt.value], own: "" }])}
                  >
                    {opt.name}
                  </BubbleButton>
                ))}
                <BubbleButton about="Nora decides herself" onPress={() => answerNora(m.id, [])}>
                  You decide
                </BubbleButton>
              </BubbleButtons>
            </>
          ) : (
            m.question.fields.map((f) => {
              const found = m.answers?.find((a) => a.field === f.id);
              const label = found ? [...found.chosen, found.own].filter(Boolean).join(", ") : undefined;
              return (
                <Stack key={f.id}>
                  <Text as="div" wrap="anywhere">{f.text}</Text>
                  {questionOpen ? null : (
                    <Text as="div" type="body-muted">{label || "Let Nora decide"}</Text>
                  )}
                </Stack>
              );
            })
          )
        ) : null}

        {m.buttons?.length ? (
          <BubbleButtons>
            {m.buttons.map((b, i) => (
              <BubbleButton
                key={i}
                icon={
                  {
                    reply: undefined,
                    open: <ArrowUpRight />,
                    open_niri: <UsersRound />,
                    open_surface: <LayoutDashboard />,
                    call: <Zap />,
                  }[b.does.kind]
                }
                state={b.state}
                about={b.does.kind === "call" ? b.does.tool : b.does.kind === "open" ? b.does.address : undefined}
                onPress={() => handleButton(b, i)}
              >
                {b.text}
              </BubbleButton>
            ))}
          </BubbleButtons>
        ) : null}

        {m.state === "failed" ? (
          <BubbleButtons label="Retry">
            <BubbleButton onPress={() => sendToNora("Try again.")}>Try again</BubbleButton>
          </BubbleButtons>
        ) : null}
      </Stack>
    </MessageBubble>
  );
}

function NoraComposer({
  field,
  draft,
  working,
  simpleQuestion,
  onSent,
}: {
  field: React.RefObject<HTMLTextAreaElement | null>;
  draft: ReturnType<typeof useMembrain>["draft"];
  working: boolean;
  simpleQuestion?: NoraMessage;
  onSent: () => void;
}) {
  const { prompts, setDraft, sendToNora, answerNora, stopNora, setQuery } = useMembrain();
  const [cursor, setCursor] = useState(draft.text.length);
  const [dismissed, setDismissed] = useState<string>();

  const trigger = useMemo(() => {
    const before = draft.text.slice(0, cursor);
    if (before.startsWith("/") && !before.includes(" ")) return { sign: "/" as const, from: 0, text: before.slice(1) };
    const match = before.match(/(?:^|\s)@([^\s]*)$/);
    if (match) {
      const text = match[1] ?? "";
      return { sign: "@" as const, from: before.length - text.length - 1, text };
    }
    return undefined;
  }, [draft.text, cursor]);

  const activeTrigger = trigger && `${trigger.sign}${trigger.from}:${trigger.text}` !== dismissed ? trigger : undefined;

  const suggestions: (ComposerOffer & { pick: () => void })[] = useMemo(() => {
    if (!activeTrigger) return [];
    const needle = activeTrigger.text.toLowerCase();
    const put = (replacement: string) => {
      const next = draft.text.slice(0, activeTrigger.from) + replacement + draft.text.slice(cursor);
      setDraft({ text: next });
      const at = activeTrigger.from + replacement.length;
      setCursor(at);
      requestAnimationFrame(() => field.current?.setSelectionRange(at, at));
    };
    if (activeTrigger.sign === "/") {
      return prompts
        .filter((p) => p.name.toLowerCase().includes(needle))
        .map((p) => ({
          id: p.id,
          name: `/${p.name}`,
          description: p.description,
          icon: <MessageSquareText />,
          pick: () => put(`/${p.name} `),
        }));
    }
    return references
      .filter((r) => r.name.toLowerCase().includes(needle))
      .map((r) => ({
        id: r.id,
        name: r.name,
        badge: { person: undefined, niri: "Niri", surface: "Glance" }[r.kind],
        icon: REF_ICONS[r.kind],
        pick: () => put(`@${r.name} `),
      }));
  }, [activeTrigger, cursor, draft.text, field, prompts, setDraft]);

  const sendable = !!draft.text.trim() || draft.images.some((i) => !i.error && i.progress === undefined);
  const submit = () => {
    if (!sendable) return;
    if (simpleQuestion && !draft.editingId && !draft.images.length) {
      answerNora(simpleQuestion.id, [{ field: simpleQuestion.question!.fields[0]!.id, chosen: [], own: draft.text.trim() }]);
      setDraft({ text: "", quote: undefined });
      return;
    }
    sendToNora();
    setQuery({ compose: null });
    onSent();
  };

  const add = (files: File[]) => {
    const items: ImageAttachment[] = files.slice(0, 4).map((f, i) => ({
      id: `up-${Date.now()}-${i}`,
      name: f.name,
      src: pictures.checkout.src,
      size: f.size || 140_000,
    }));
    setDraft({ images: [...draft.images, ...items] });
  };

  return (
    <Composer
      layout="line"
      inputRef={field}
      label="Message to Nora"
      placeholder={simpleQuestion ? "Choose above, or write another answer…" : working ? "Write the next message (it waits until Nora is done)…" : "Message Nora · / for prompts, @ to mention"}
      value={draft.text}
      onChange={(text, at) => {
        setDraft({ text });
        setCursor(at);
        setDismissed(undefined);
      }}
      onCursor={(at) => at !== null && setCursor(at)}
      onSend={submit}
      onEscape={
        draft.editingId
          ? () => (setDraft({ editingId: undefined, text: "" }), setQuery({ compose: null }))
          : draft.quote
            ? () => (setDraft({ quote: undefined }), setQuery({ compose: null }))
            : undefined
      }
      onFiles={add}
      suggestions={suggestions}
      suggestionsLabel={activeTrigger?.sign === "/" ? "Saved prompts" : "People, Niris, and Glance surfaces"}
      onPick={(o) => (o as (typeof suggestions)[number]).pick()}
      onCloseSuggestions={() => activeTrigger && setDismissed(`${activeTrigger.sign}${activeTrigger.from}:${activeTrigger.text}`)}
      above={
        draft.editingId || draft.quote || draft.images.length ? (
          <>
            {draft.editingId ? (
              <QuoteBox
                name="Editing waiting message"
                action={
                  <IconButton label="Cancel editing" onClick={() => (setDraft({ editingId: undefined, text: "" }), setQuery({ compose: null }))}>
                    <X />
                  </IconButton>
                }
              >
                Changes apply before Nora starts this message
              </QuoteBox>
            ) : draft.quote ? (
              <QuoteBox
                name={draft.quote.nora ? "Nora" : "You"}
                action={
                  <IconButton label="Remove quote" onClick={() => (setDraft({ quote: undefined }), setQuery({ compose: null }))}>
                    <X />
                  </IconButton>
                }
              >
                {draft.quote.text}
              </QuoteBox>
            ) : null}
            {draft.images.length ? (
              <Stack direction="row" gap="sm" wrap>
                {draft.images.map((img) => (
                  <FileCard
                    key={img.id}
                    name={img.name}
                    kind="image/png"
                    size={img.size}
                    picture={img.src}
                    progress={img.progress}
                    error={img.error}
                    actions={
                      <IconButton label={`Remove ${img.name}`} onClick={() => setDraft({ images: draft.images.filter((x) => x.id !== img.id) })}>
                        <X />
                      </IconButton>
                    }
                  />
                ))}
              </Stack>
            ) : null}
          </>
        ) : undefined
      }
      start={
        draft.editingId ? null : (
          <FilePicker onFiles={add} accept="image/*">
            {(openPicker) => (
              <IconButton label="Attach images" size="lg" onClick={openPicker}>
                <Paperclip />
              </IconButton>
            )}
          </FilePicker>
        )
      }
      end={
        working && !sendable ? (
          <IconButton label="Stop Nora" size="lg" shape="circle" variant="outline" onClick={stopNora}>
            <Square />
          </IconButton>
        ) : (
          <IconButton label={draft.editingId ? "Save" : "Send"} size="lg" shape="circle" variant="solid" disabled={!sendable} onClick={submit}>
            <ArrowUp />
          </IconButton>
        )
      }
    />
  );
}
