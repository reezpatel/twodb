import { Banner, Button, ChatDivider, ComposerPlace, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, DropZone, EmptyState, IconButton, MessageScroller, PaneHead, Popover, PopoverContent, PopoverTrigger, Stack, Text, TypingLine } from "@twodb/blocks";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Boxes, Brain, Ellipsis, MessageCircle, Settings, Square, WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { ImageInfo, Overview } from "../api/membrain.ts";
import { entries } from "../lib/entries.ts";
import type { Shown } from "../lib/nora.ts";
import { useMembrain, useNora, useShows } from "../parts/context.tsx";
import { useHost } from "../parts/data.ts";
import type { Beside } from "../parts/nav.ts";
import { Message, type MessageActions } from "./Message.tsx";
import { Viewer } from "./Viewer.tsx";
import { Write } from "./Write.tsx";

interface GoTo {
  key: string;
  where: "center" | "top";
  turn: number;
}
let turns = 0;
const COULD = ["What needs my attention today?", "Show my open tickets as a surface", "What can you do for me?"];

/** The conversation with Nora: a messenger. What she does for it is behind "Show thinking". */
export function NoraPage({ overview, onOpen }: { overview?: Overview; onOpen: (b: Beside) => void }) {
  const { nora, above, zone } = useMembrain();
  const host = useHost();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const show = useShows();
  const messages = useNora((s) => s.messages);
  const ready = useNora((s) => s.ready);
  const older = useNora((s) => s.older);
  const status = useNora((s) => s.status);
  const about = useNora((s) => s.about);
  const offline = useNora((s) => s.offline);
  const field = useRef<HTMLTextAreaElement>(null);
  const [goTo, setGoTo] = useState<GoTo>();
  const [marked, setMarked] = useState<string>();
  const [view, setView] = useState<{ image: ImageInfo; message: Shown }>();
  const [newAfter, setNewAfter] = useState<number>();
  const [seenTo, setSeenTo] = useState(0);
  const working = status === "working";
  const question = status === "waiting" ? messages.findLast((m) => m.question && !m.answers) : undefined;

  const move = useCallback((key: string, where: GoTo["where"]) => setGoTo({ key, where, turn: ++turns }), []);
  // The line above the new ones stays as long as the page is open.
  useEffect(() => {
    if (!ready) return;
    const seen = nora.seenBefore;
    const news = seen !== undefined && nora.now().messages.some((m) => m.nora && m.number > seen);
    setNewAfter(news ? seen : undefined);
    move(news ? "new" : "end", "top");
  }, [ready, nora, move]);
  const list = useMemo(() => entries(messages, zone, newAfter), [messages, zone, newAfter]);
  const numbers = useMemo(() => {
    let last = 0;
    return new Map(list.map((e) => [e.key, (last = Math.max(last, e.kind === "message" && e.message.number < Number.MAX_SAFE_INTEGER ? e.message.number : 0))]));
  }, [list]);
  const at = useRef(0);
  const onSeen = useCallback(
    (key: string) => {
      at.current = numbers.get(key) ?? 0;
      if (document.visibilityState !== "visible") return;
      nora.seen(at.current);
      setSeenTo((n) => Math.max(n, at.current));
    },
    [nora, numbers],
  );
  useEffect(() => {
    const back = () => document.visibilityState === "visible" && nora.seen(at.current);
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [nora]);
  const actions = useMemo<MessageActions>(
    () => ({
      open: onOpen,
      view: (image, message) => setView({ image, message }),
      focus: () => field.current?.focus(),
      jump: (id) =>
        void nora.find(id).then((there) => {
          if (!there) return toast("This message is not there any more.", { tone: "error" });
          move(id, "center");
          setMarked(id);
          setTimeout(() => setMarked((now) => (now === id ? undefined : now)), 2200);
        }),
    }),
    [nora, onOpen, move, toast],
  );
  const stop = () => void host.call("membrain.nora.stop", {}).catch((e) => toast(messageOf(e), { tone: "error" }));
  const thinking = () => onOpen({ kind: "thinking", id: "now" });
  const add = (files: File[]) => {
    const problem = nora.addImages(files);
    if (problem) toast(problem, { tone: "error" });
  };
  return (
    <>
      <PaneHead level={1} title="Nora" about={working ? (about ?? "Works") : question ? "Waits for your answer" : "Only you can see this"}>
        {working ? (
          <IconButton label="Show thinking" size="lg" onClick={thinking}>
            <Brain />
          </IconButton>
        ) : null}
        <Popover>
          <PopoverTrigger asChild>
            <IconButton label="Workspace and spaces" size="lg">
              <Boxes />
            </IconButton>
          </PopoverTrigger>
          <PopoverContent align="end" collisionPadding={8}>
            <Stack gap="sm">
              <Text variant="caption">Nora works in the spaces that are selected when you write. Niris stay in those they began with.</Text>
              {above}
            </Stack>
          </PopoverContent>
        </Popover>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="More" size="lg">
              <Ellipsis />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={8}>
            <DropdownMenuItem disabled={!working && !question} onSelect={stop}>
              <Square /> Stop
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void navigate("/settings/nora")}>
              <Settings /> Model and instructions
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void navigate("/settings/machine")}>
              <Settings /> Command machine
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </PaneHead>
      {offline ? (
        <Banner tone="warning" icon={<WifiOff />}>
          {offline}
        </Banner>
      ) : null}
      {overview && !overview.has_model ? (
        <Banner tone="warning" actions={<Button size="xs" variant="secondary" onClick={() => void navigate("/settings/nora")}>Choose one</Button>}>
          Nora has no model yet.
        </Banner>
      ) : null}
      <DropZone onFiles={add} label="Drop images to send them">
        {!ready ? (
          <Stack grow fill align="center" justify="center">
            <Text variant="muted">Loading…</Text>
          </Stack>
        ) : list.length ? (
          <MessageScroller label="Messages" before={older} after={false} onStart={() => void nora.older()} onEnd={() => {}} goTo={goTo} onSeen={onSeen} onNewest={() => move("end", "top")} news={messages.filter((m) => m.nora && m.number > Math.max(seenTo, nora.seenBefore ?? 0)).length}>
            {list.map((e) => (
              <Stack key={e.key} data-key={e.key}>
                {e.kind === "day" ? (
                  <Stack align="center" padding="sm">
                    <ChatDivider>{show.day(e.day)}</ChatDivider>
                  </Stack>
                ) : e.kind === "new" ? (
                  <ChatDivider tone="new">New messages</ChatDivider>
                ) : (
                  <Message message={e.message} first={e.first} marked={marked === e.key} open={question?.id === e.key} stopped={!working && !question} actions={actions} />
                )}
              </Stack>
            ))}
          </MessageScroller>
        ) : (
          <EmptyState
            size="fill"
            icon={<MessageCircle />}
            title="Write to Nora"
            description="She works with everything in TwoDB, starts Niris for larger tasks, and puts what you look at often into Glance."
            action={
              <Stack gap="xs" align="center">
                {COULD.map((t) => (
                  <Button key={t} variant="soft" size="sm" onClick={() => nora.say(t)}>
                    {t}
                  </Button>
                ))}
              </Stack>
            }
          />
        )}
        <TypingLine onOpen={thinking}>{working ? `Nora is typing… ${about ? `(${about})` : ""}` : undefined}</TypingLine>
        <ComposerPlace wide>
          <Write
            field={field}
            question={question}
            onSent={() => {
              setNewAfter(undefined);
              move("end", "top");
            }}
          />
        </ComposerPlace>
      </DropZone>
      {view ? <Viewer {...view} onClose={() => setView(undefined)} /> : null}
    </>
  );
}
