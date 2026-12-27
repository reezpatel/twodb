import { answerText } from "@twodb/agent-chat";
import { messageOf, newId, useToasts } from "@twodb/app-kit";
import {
  BubbleButton, BubbleButtons, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, Markdown, MediaGrid, MessageBubble, QuoteBox, SentTicks, Stack, Text, type SentState,
} from "@twodb/blocks";
import { ArrowUpRight, Brain, Copy, Ellipsis, LayoutDashboard, Pencil, Reply, SendHorizontal, Trash2, UsersRound, Zap } from "lucide-react";
import { memo, useMemo, useState } from "react";
import type { Button as Choice, ImageInfo } from "../api/membrain.ts";
import type { Shown } from "../lib/nora.ts";
import { withNames } from "../lib/text.ts";
import { useMembrain, useShows } from "../parts/context.tsx";
import { useHost } from "../parts/data.ts";
import type { Beside } from "../parts/nav.ts";
import { useImage } from "./images.ts";

export interface MessageActions {
  open: (b: Beside) => void;
  view: (image: ImageInfo, message: Shown) => void;
  jump: (id: string) => void;
  /** The cursor goes to the field. */
  focus: () => void;
}
const TICKS: Record<Shown["state"], SentState> = { sending: "waiting", refused: "failed", waiting: "sent", taken: "read", removed: "sent", failed: "failed" };

/** One message with everything around it. */
export const Message = memo(function Message({ message: m, first, marked, open, stopped, actions }: { message: Shown; first: boolean; marked: boolean; /** Its question waits for an answer. */ open: boolean; /** Nora does not work, so what waits is not begun by itself. */ stopped: boolean; actions: MessageActions }) {
  const { nora } = useMembrain();
  const host = useHost();
  const show = useShows();
  const { toast } = useToasts();
  const [menu, setMenu] = useState(false);
  const run = (work: Promise<unknown>) => void work.catch((e) => toast(messageOf(e), { tone: "error" }));
  const there = m.state !== "sending" && m.state !== "refused";
  const waits = m.state === "waiting" && !m.nora;
  const plain = useMemo(() => withNames(m.text || m.question?.text || "", m.names), [m]);
  const quote = () => {
    nora.write({ quote: { id: m.id, nora: m.nora, text: plain.slice(0, 200) || "Image" } });
    actions.focus();
  };
  const items = (
    <>
      {there ? (
        <DropdownMenuItem onSelect={quote}>
          <Reply /> Reply
        </DropdownMenuItem>
      ) : null}
      {m.nora && m.steps ? (
        <DropdownMenuItem onSelect={() => actions.open({ kind: "thinking", id: m.id })}>
          <Brain /> Show thinking
        </DropdownMenuItem>
      ) : null}
      {plain ? (
        <DropdownMenuItem onSelect={() => run(navigator.clipboard.writeText(plain).then(() => toast("Copied")))}>
          <Copy /> Copy
        </DropdownMenuItem>
      ) : null}
      {waits ? (
        <>
          <DropdownMenuItem onSelect={() => run(host.call("membrain.nora.send_now", {}))}>
            <SendHorizontal /> Send now
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              nora.edit(m, plain);
              // The menu gives the keyboard back to its button first.
              setTimeout(actions.focus, 60);
            }}
          >
            <Pencil /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => run(host.call("membrain.nora.change_message", { id: m.id, text: null }))}>
            <Trash2 /> Remove
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
  const names = useMemo(() => new Map(m.names.map((n) => [n.id as string, n])), [m.names]);
  return (
    <MessageBubble
      label={`${m.nora ? "Nora" : "You"}, ${show.time(m.at)}`}
      side={m.nora ? "theirs" : "mine"}
      first={first}
      marked={marked}
      tone={m.state === "failed" || m.state === "refused" ? "failed" : "normal"}
      quote={
        m.quote || m.after ? (
          <>
            {m.after ? (
              <QuoteBox name="Result of a Niri" tone="ion" onOpen={() => actions.open({ kind: "niri", id: m.after!.id })}>
                {m.after.name}
              </QuoteBox>
            ) : null}
            {m.quote ? (
              <QuoteBox name={m.quote.nora ? "Nora" : "You"} onOpen={() => actions.jump(m.quote!.id)}>
                {m.quote.text}
              </QuoteBox>
            ) : null}
          </>
        ) : undefined
      }
      media={m.images.length ? <Images message={m} onView={actions.view} /> : undefined}
      meta={
        <>
          <time dateTime={new Date(m.at).toISOString()} title={show.full(m.at)}>
            {show.time(m.at)}
          </time>
          {m.nora ? null : <SentTicks state={TICKS[m.state]} />}
        </>
      }
      thread={
        m.state === "refused" ? (
          <>
            <Text as="span" variant="danger">
              {m.why}{" "}
            </Text>
            <Button size="xs" variant="link" onClick={() => nora.again(m.id)}>
              Try again
            </Button>
            <Button size="xs" variant="link" onClick={() => nora.throwAway(m.id)}>
              Throw away
            </Button>
          </>
        ) : waits && stopped ? (
          <>
            <Text as="span" variant="caption">
              Nora has not begun.{" "}
            </Text>
            <Button size="xs" variant="link" onClick={() => run(host.call("membrain.nora.send_now", {}))}>
              Send now
            </Button>
          </>
        ) : undefined
      }
      tools={
        there ? (
          <>
            <IconButton label="Reply" onClick={quote}>
              <Reply />
            </IconButton>
            {m.nora && m.steps ? (
              <IconButton label="Show thinking" onClick={() => actions.open({ kind: "thinking", id: m.id })}>
                <Brain />
              </IconButton>
            ) : null}
            <DropdownMenu open={menu} onOpenChange={setMenu}>
              <DropdownMenuTrigger asChild>
                <IconButton label="More">
                  <Ellipsis />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" collisionPadding={8}>
                {items}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : undefined
      }
      busy={menu}
      onMenu={there ? () => setMenu(true) : undefined}
      onSwipe={there ? quote : undefined}
    >
      {m.text || m.question || m.buttons.length || m.state === "failed" ? (
        <Stack gap="xs">
          {m.text ? (
            <Markdown
              dialect="chat"
              mention={(id) => names.get(id)?.name}
              opens={(id) => names.get(id)?.kind !== "person"}
              onMention={(id) => {
                const r = names.get(id);
                if (r && r.kind !== "person") actions.open({ kind: r.kind, id: r.id });
              }}
            >
              {m.text}
            </Markdown>
          ) : null}
          {m.question ? <Question message={m} open={open} /> : null}
          {m.buttons.length ? <Buttons message={m} actions={actions} /> : null}
          {m.state === "failed" ? (
            <BubbleButtons label="What now">
              <BubbleButton onPress={() => nora.say("Try again.")}>Try again</BubbleButton>
            </BubbleButtons>
          ) : null}
        </Stack>
      ) : undefined}
    </MessageBubble>
  );
});

function Images({ message, onView }: { message: Shown; onView: MessageActions["view"] }) {
  const [a, b, c, d] = message.images;
  // Each has a query of its own, and never more than four are drawn.
  const [one, two, three, four] = [useImageOr(a), useImageOr(b), useImageOr(c), useImageOr(d)];
  const read = [one, two, three, four];
  return <MediaGrid items={message.images.map((i, n) => ({ id: i.id, name: i.name, kind: "picture", src: read[n]?.src, failed: read[n]?.failed, onOpen: () => onView(i, message) }))} onMore={() => onView(message.images[3]!, message)} />;
}
const NONE: ImageInfo = { id: "" as ImageInfo["id"], name: "" };
function useImageOr(i: ImageInfo | undefined) {
  return useImage(i ?? NONE, true, !!i);
}

function Buttons({ message: m, actions }: { message: Shown; actions: MessageActions }) {
  const host = useHost();
  const { toast } = useToasts();
  const [pressed, setPressed] = useState<ReadonlySet<number>>(new Set());
  // One answer is enough.
  const answered = m.buttons.some((b) => b.does.kind === "reply" && b.state === "done");
  const press = (b: Choice, n: number) => {
    const { does } = b;
    if (does.kind === "open") return host.openPage(does.address);
    if (does.kind === "open_niri") return actions.open({ kind: "niri", id: does.niri });
    if (does.kind === "open_surface") return actions.open({ kind: "surface", id: does.surface });
    setPressed((all) => new Set([...all, n]));
    const back = () => setPressed((all) => new Set([...all].filter((x) => x !== n)));
    // The new state comes with the message.
    host.call("membrain.nora.press", { id: newId<"Pressed">(), message: m.id, button: n }).then(() => setTimeout(back, 1_000), (e) => (back(), toast(messageOf(e), { tone: "error" })));
  };
  const state = (b: Choice, n: number) => {
    if (b.does.kind === "reply" && answered && b.state !== "done") return "off" as const;
    if (b.state === "unknown") return "off" as const;
    return pressed.has(n) && (b.state === "ready" || b.state === "failed") ? ("working" as const) : b.state;
  };
  const failed = m.buttons.filter((b) => b.error);
  return (
    <>
      <BubbleButtons>
        {m.buttons.map((b, n) => (
          <BubbleButton key={n} icon={{ reply: undefined, open: <ArrowUpRight />, open_niri: <UsersRound />, open_surface: <LayoutDashboard />, call: <Zap /> }[b.does.kind]} state={state(b, n)} about={b.does.kind === "call" ? b.does.tool : b.does.kind === "open" ? b.does.address : undefined} onPress={() => press(b, n)}>
            {b.text}
          </BubbleButton>
        ))}
      </BubbleButtons>
      {failed.map((b, n) => (
        <Text key={n} as="div" variant="caption" wrap="anywhere">
          {b.text}: {b.error}
        </Text>
      ))}
    </>
  );
}

/** One question with a few answers is answered with a button. Several are a form where one writes, see `Write`. */
export const isSimple = (q: NonNullable<Shown["question"]>) => q.fields.length === 1 && !q.fields[0]!.multiple && !q.url;

function Question({ message: m, open }: { message: Shown; open: boolean }) {
  const host = useHost();
  const { toast } = useToasts();
  const [busy, setBusy] = useState<string>();
  const card = m.question!;
  const answer = (value: string | undefined) => {
    setBusy(value ?? "");
    const answers = value === undefined ? [] : [{ field: card.fields[0]!.id, chosen: [value], own: "" }];
    host.call("membrain.nora.answer", { message: m.id, answers }).catch((e) => (setBusy(undefined), toast(messageOf(e), { tone: "error" })));
  };
  if (open && isSimple(card)) {
    const f = card.fields[0]!;
    const options = f.kind === "yes_no" && !f.options.length ? [{ value: "true", name: "Yes" }, { value: "false", name: "No" }] : f.options;
    return (
      <>
        <Text as="div" wrap="anywhere">
          {f.text || card.text}
        </Text>
        <BubbleButtons label="Answers">
          {options.map((o) => (
            <BubbleButton key={o.value} state={busy === undefined ? "ready" : busy === o.value ? "working" : "off"} onPress={() => answer(o.value)}>
              {o.name}
            </BubbleButton>
          ))}
          <BubbleButton state={busy === undefined ? "ready" : busy === "" ? "working" : "off"} about="Nora decides herself" onPress={() => answer(undefined)}>
            You decide
          </BubbleButton>
        </BubbleButtons>
      </>
    );
  }
  return card.fields.map((f) => (
    <Stack key={f.id}>
      <Text as="div" wrap="anywhere">
        {f.text || card.text}
      </Text>
      {open ? null : (
        <Text as="div" variant="muted" wrap="anywhere">
          {answerText(f, m.answers ?? []) ?? "Not answered"}
        </Text>
      )}
    </Stack>
  ));
}
