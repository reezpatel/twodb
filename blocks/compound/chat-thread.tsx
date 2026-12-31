import * as React from "react";
import { ArrowUp, Archive, BellOff, Check, ChevronDown, ChevronLeft, ChevronUp, EyeOff, FileText, MessageCircle, MoreHorizontal, Paperclip, Phone, Pin, Reply, Smile, Users, Video, X } from "lucide-react";
import { Avatar } from "../src/avatar";
import { Badge } from "../src/badge";
import { Button } from "../src/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../src/collapsible";
import { Chip } from "../src/chip";
import { FileCard } from "../src/file-card";
import { MediaGrid } from "../src/media-grid";
import { MediaViewer } from "../src/media-viewer";
import { VoicePlayer } from "../src/voice";
import { Drawer } from "../src/drawer";
import { IconButton } from "../src/icon-button";
import { QuoteBox, SentTicks } from "../src/message-bubble";
import { Composer, ComposerPlace } from "../src/agent/composer";
import { Popover, PopoverContent, PopoverTrigger } from "../src/popover";
import { MessageScroller } from "../src/message-scroller";
import { ChatDivider } from "../src/chat";
import { useLongPress } from "../src/use-long-press";
import { useSwipe } from "../src/use-swipe";
import { cn } from "../src/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./dropdown-menu";

export interface ChatMember {
  id: string;
  name: string;
  /** Replaces the generated `Avatar`, such as with a loaded picture. */
  avatar?: React.ReactNode;
  status?: "online" | "busy" | "away" | "offline";
  role?: string;
  /** Beside the name, such as that it is an agent. */
  badge?: React.ReactNode;
}

export interface ChatReaction {
  emoji: string;
  count: number;
  mine?: boolean;
  names?: string;
}

export interface ChatMessage {
  id: string;
  authorId: string;
  body: React.ReactNode;
  /** Used for copying text and for conversation previews. */
  text?: string;
  time: string;
  /** ISO timestamp for the `<time dateTime>` attribute. */
  dateTime?: string;
  /** Full date/time tooltip shown on hover over `time`. */
  timeTitle?: string;
  date?: string;
  /** Explicitly starts a new sender group (e.g., after a time gap). */
  first?: boolean;
  /** `null` shows no ticks, such as for a call. */
  delivery?: "waiting" | "sent" | "arrived" | "read" | "failed" | null;
  replyTo?: string;
  /** What it answers, if that is not among the messages here. */
  quote?: { id: string; name: string; text: React.ReactNode };
  reactions?: ChatReaction[];
  attachment?: ChatAttachment;
  /** Instead of `attachment`, for several of them. Pictures are in one grid. */
  attachments?: ChatAttachment[];
  /** Custom attachment or media node when the app manages async loading or upload state itself. */
  media?: React.ReactNode;
  /** Styles the bubble as visual media (images/video) when using `media`. */
  visual?: boolean;
  /** A line in the middle that nobody wrote, such as who joined. `new` is where the unread ones begin. */
  notice?: boolean | "new";
  tone?: "normal" | "failed" | "deleted";
  /** Inside, above everything, such as "Forwarded". */
  label?: React.ReactNode;
  /** Before the time, such as "edited". */
  meta?: React.ReactNode;
  /** Below the reactions, such as the way into its thread. */
  below?: React.ReactNode;
  /** Collapse plain text after roughly 500 characters. Set false to opt out. */
  long?: boolean;
  /** Additional reasoning, shown after a link-style disclosure. */
  thinking?: React.ReactNode;
  /** Generic expandable content for plugins: reasoning, details, traces, or anything else. */
  disclosure?: ChatDisclosure;
  /** A viewer-only notice, not sent to the other members. */
  ephemeral?: boolean | { label?: React.ReactNode; onDismiss?: () => void };
  /** Buttons or options the person can choose from. */
  actions?: ChatMessageAction[];
  /** An A2UI-style surface or any plugin-defined widget payload. */
  widget?: unknown;
}

export interface ChatDisclosure {
  children: React.ReactNode;
  showLabel?: React.ReactNode;
  hideLabel?: React.ReactNode;
  defaultOpen?: boolean;
  /** Omit for local disclosure state. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export interface ChatCommand {
  /** Name without the leading slash. */
  name: string;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  /** Defaults to clearing the composer. Set `insert` to keep the command in the draft. */
  insert?: string;
}


export type ChatAttachmentKind = "image" | "video" | "audio" | "file";
export interface ChatAttachment {
  /** Needed if two of one message can have the same name. */
  id?: string;
  name: string;
  kind?: ChatAttachmentKind;
  /** MIME type, used to infer the media kind when `kind` is omitted. */
  type?: string;
  /** Local or remote URL for the image, video, audio, or downloadable file. */
  src?: string;
  detail?: string;
  size?: number;
  /** Audio duration in milliseconds. */
  duration?: number;
  width?: number;
  height?: number;
  /** Video thumbnail, or a different preview for a document. */
  poster?: string;
  loudness?: number[];
  /** Gets a recording when it is played, instead of `src`. */
  load?: () => Promise<string>;
  /** Disables playback while an audio attachment is still arriving. */
  disabled?: boolean;
  /** While it is sent, from 0 to 1. */
  progress?: number;
  error?: string;
  onCancel?: () => void;
  /** Instead of the own viewer, or of saving it. */
  onOpen?: () => void;
  /** Buttons of a file. */
  actions?: React.ReactNode;
}

export interface ChatMessageAction {
  id: string;
  label: string;
  icon?: React.ReactNode;
  selected?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}

export interface ChatConversation {
  id: string;
  title: string;
  description?: string;
  avatar?: React.ReactNode;
  members: ChatMember[];
  messages: ChatMessage[];
  typing?: string;
}

export interface ChatSend {
  conversationId: string;
  text: string;
  attachments: File[];
  replyTo?: string;
}

/** What a chat of a plugin may not have. All are there unless one is set to `false`. */
export interface ChatThreadControls {
  /** Audio and video calls. */
  calls?: boolean;
  /** Pin, mute and archive. */
  menu?: boolean;
  /** Adding files, and what was shared. */
  attachments?: boolean;
  /** Reacting and replying to a message. */
  reactions?: boolean;
}

export interface ChatThreadProps {
  controls?: ChatThreadControls;
  /** Buttons at the end of the header. */
  actions?: React.ReactNode;
  /** `flush` has no frame of its own, such as inside of a panel. */
  variant?: "card" | "flush";
  conversation: ChatConversation;
  viewerId: string;
  onSend: (message: ChatSend) => void;
  onReaction?: (messageId: string, emoji: string) => void;
  /** Called when a message option is chosen. `onClick` can be used instead. */
  onMessageAction?: (messageId: string, actionId: string) => void;
  onCall?: (kind: "audio" | "video") => void;
  onBack?: () => void;
  /** Opens a conversation list, typically on a small screen. */
  onShowInbox?: () => void;
  /** Uses the built-in responsive member drawer by default. */
  onShowDetails?: () => void;
  showDetailsButton?: boolean;
  /** A notice or app-specific action beneath the composer. */
  footer?: React.ReactNode;
  /** Extra controls immediately before the send button, such as choosing a SIM. */
  sendActions?: React.ReactNode;
  /** Slash commands offered while typing `/` at the start of the draft. */
  commands?: ChatCommand[];
  onCommand?: (command: ChatCommand) => void;
  onDismissEphemeral?: (messageId: string) => void;
  /** The app persists the in-progress message, or counts SMS segments. */
  onDraftChange?: (text: string) => void;
  /** An app-owned draft restored when this conversation is opened. */
  initialDraft?: string;
  /** Only the composer, when the app supplies its own conversation history. */
  composerOnly?: boolean;
  /** Renders plugin-owned A2UI surfaces or custom widgets with their own data and actions. */
  renderWidget?: (widget: unknown, message: ChatMessage) => React.ReactNode;
  className?: string;
  /** Replaces the header, such as with the `PaneHead` that the other panes of the app have. */
  header?: React.ReactNode;
  /** Between the header and the messages, such as a pinned message. */
  banner?: React.ReactNode;
  /** Instead of the messages, such as while they are loaded. */
  content?: React.ReactNode;
  /** Replaces the composer, such as with a `ChatComposer` whose draft belongs to the app. */
  composer?: React.ReactNode;
  /** Names and faces of the others. Not needed between two people. */
  authors?: boolean;
  /** A name was pressed. */
  onMember?: (id: string) => void;
  /** Goes to a message whenever `turn` changes. `end` is the newest one. */
  goTo?: { key: string; where: "center" | "top"; turn: number };
  /** There are older or newer messages that are not loaded yet. */
  before?: boolean;
  after?: boolean;
  /** Called when the top or bottom of the scroller comes near. */
  onStart?: () => void;
  onEnd?: () => void;
  /** The last visible entry key, and whether nothing is below it. */
  onSeen?: (key: string, atEnd: boolean) => void;
  /** Pressing the button in the corner to jump to the newest messages. */
  onNewest?: () => void;
  /** Unread count shown on the jump-to-newest button. */
  news?: number;
  /** A quote was pressed. Otherwise the thread goes there itself. */
  onJump?: (messageId: string) => void;
  /** Shown for a moment, after jumping to it. */
  marked?: string;
  selected?: string[];
  /** While some are selected, pressing a message selects it. */
  onSelect?: (messageId: string) => void;
  /** Buttons for a message, above its bubble while the pointer is on it. They replace reacting and replying. */
  messageTools?: (message: ChatMessage) => React.ReactNode;
  /** Opens the menu that is in `messageTools`: a long press, the second mouse button, or Enter. */
  onMessageMenu?: (messageId: string) => void;
  /** Swiped to the right on a phone. */
  onMessageSwipe?: (messageId: string) => void;
}

function attachmentKind(attachment: ChatAttachment): ChatAttachmentKind {
  if (attachment.kind) return attachment.kind;
  if (attachment.type?.startsWith("image/")) return "image";
  if (attachment.type?.startsWith("video/")) return "video";
  if (attachment.type?.startsWith("audio/")) return "audio";
  return "file";
}

const isVisual = (attachment: ChatAttachment) => ["image", "video"].includes(attachmentKind(attachment));
const attachmentsOf = (message: ChatMessage) => message.attachments ?? (message.attachment ? [message.attachment] : []);
const save = (attachment: ChatAttachment) => {
  const link = document.createElement("a");
  link.href = attachment.src!;
  link.download = attachment.name;
  link.click();
};

function ChatAttachments({ attachments }: { attachments: ChatAttachment[] }) {
  const [open, setOpen] = React.useState<number>();
  const visual = attachments.filter(isVisual);
  const shown = open === undefined ? undefined : visual[open];
  const kindOf = (attachment: ChatAttachment) => (attachmentKind(attachment) === "image" ? "picture" as const : "video" as const);
  const view = (attachment: ChatAttachment, index: number) => () => attachment.onOpen ? attachment.onOpen() : setOpen(index);
  return <div className="flex min-w-0 flex-col gap-2">
    {visual.length ? <MediaGrid onMore={visual[3] ? view(visual[3], 3) : undefined} items={visual.map((attachment, index) => {
      const video = kindOf(attachment) === "video";
      return { id: attachment.id ?? attachment.name, name: attachment.name, kind: kindOf(attachment), src: video ? attachment.poster : attachment.src, blurred: video ? attachment.poster : undefined, width: attachment.width, height: attachment.height, millis: attachment.duration, progress: attachment.progress, failed: !!attachment.error, onCancel: attachment.onCancel, onOpen: view(attachment, index) };
    })} /> : null}
    {attachments.filter((attachment) => !isVisual(attachment)).map((attachment) => {
      const kind = attachmentKind(attachment);
      return <div key={attachment.id ?? attachment.name} data-slot={`chat-${kind}-attachment`} className="min-w-0">
        {kind === "audio" ? <div className="min-w-0"><p className="typ-body-bold mb-2 truncate">{attachment.name}</p><VoicePlayer load={attachment.load ?? (async () => attachment.src ?? "")} millis={attachment.duration ?? 0} loudness={attachment.loudness ?? []} disabled={attachment.disabled ?? (!attachment.src && !attachment.load)} /></div> : <FileCard name={attachment.name} kind={attachment.type ?? "application/octet-stream"} size={attachment.size} detail={attachment.detail} progress={attachment.progress} error={attachment.error} actions={attachment.actions} appearance="raised" picture={attachment.poster} onOpen={attachment.onOpen ?? (attachment.src ? () => save(attachment) : undefined)} />}
      </div>;
    })}
    {shown ? <MediaViewer item={{ id: shown.id ?? shown.name, name: shown.name, kind: kindOf(shown), src: shown.src, width: shown.width, height: shown.height }} title={shown.name} description={shown.detail} onClose={() => setOpen(undefined)} onBefore={open! > 0 ? () => setOpen(open! - 1) : undefined} onAfter={open! < visual.length - 1 ? () => setOpen(open! + 1) : undefined} /> : null}
  </div>;
}

function ChatMessageText({ text, long = true }: { text: string; long?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const expanded = long && text.length > 500;
  if (!expanded) return <p className="whitespace-pre-wrap">{text}</p>;
  const paragraph = text.lastIndexOf("\n\n", 500);
  const word = text.lastIndexOf(" ", 500);
  const breakAt = paragraph > 250 ? paragraph : word > 250 ? word : 500;
  const preview = text.slice(0, breakAt).trimEnd();
  const id = React.useId();
  return <Collapsible variant="ghost" open={open} onOpenChange={setOpen} className="min-w-0">
    {!open ? <p data-slot="chat-message-preview" className="whitespace-pre-wrap [mask-image:linear-gradient(to_bottom,var(--ink)_calc(100%-1rem),transparent)]">{preview}</p> : null}
    <CollapsibleContent id={id} className="min-w-0">
      <p data-slot="chat-message-full" className="whitespace-pre-wrap">{text}</p>
    </CollapsibleContent>
    <CollapsibleTrigger aria-controls={id} className="typ-caption mt-2 flex w-fit items-center gap-1 rounded-sm outline-none hover:typ-body focus-visible:outline-2 focus-visible:outline-ion-deep">{open ? "Show less" : "Show more"}{open ? <ChevronUp aria-hidden className="size-3.5" /> : <ChevronDown aria-hidden className="size-3.5" />}</CollapsibleTrigger>
  </Collapsible>;
}

function ChatMessageDisclosure({ disclosure }: { disclosure: ChatDisclosure }) {
  const [internalOpen, setInternalOpen] = React.useState(disclosure.defaultOpen ?? false);
  const open = disclosure.open ?? internalOpen;
  const setOpen = (next: boolean) => { setInternalOpen(next); disclosure.onOpenChange?.(next); };
  const id = React.useId();
  return <Collapsible variant="ghost" open={open} onOpenChange={setOpen} className="mb-2 min-w-0">
    <CollapsibleTrigger aria-controls={id} className="typ-caption flex w-fit items-center rounded-sm underline decoration-outline underline-offset-4 outline-none hover:typ-info focus-visible:outline-2 focus-visible:outline-ion-deep">{open ? disclosure.hideLabel ?? "Hide thinking" : disclosure.showLabel ?? "Show thinking"}</CollapsibleTrigger>
    <CollapsibleContent id={id} className="typ-body-muted mt-2 border-l-2 border-outline pl-3 whitespace-pre-wrap">{disclosure.children}</CollapsibleContent>
  </Collapsible>;
}

interface ChatMessageRowProps extends Pick<ChatThreadProps, "onReaction" | "onMessageAction" | "onDismissEphemeral" | "renderWidget" | "onMember" | "viewerId"> {
  message: ChatMessage;
  previous?: ChatMessage;
  next?: ChatMessage;
  conversation: ChatConversation;
  reactions: boolean;
  authors: boolean;
  marked: boolean;
  selected: boolean;
  jump: (messageId: string) => void;
  onReply: () => void;
  onSelect?: () => void;
  onMenu?: () => void;
  onSwipe?: () => void;
  /** `undefined` has reacting and replying, `null` nothing. */
  tools?: React.ReactNode;
}
function ChatMessageRow({ message, previous, next, conversation, viewerId, reactions, authors, marked, selected, jump, onReply, onSelect, onMenu, onSwipe, tools, onReaction, onMessageAction, onDismissEphemeral, renderWidget, onMember }: ChatMessageRowProps) {
                const member = conversation.members.find((person) => person.id === message.authorId);
                const mine = message.authorId === viewerId;
                const first = message.first ?? (!previous || previous.notice || previous.authorId !== message.authorId || previous.date !== message.date);
                const last = !!next?.first || !next || next.notice || next.authorId !== message.authorId || next.date !== message.date;
                const reply = conversation.messages.find((candidate) => candidate.id === message.replyTo);
                const replyAuthor = conversation.members.find((person) => person.id === reply?.authorId);
                const quote = message.quote ?? (reply ? { id: reply.id, name: mine && reply.authorId === viewerId ? "You" : replyAuthor?.name ?? "Member", text: reply.text ?? reply.body } : undefined);
                const attachments = attachmentsOf(message);
                const hasAttachments = attachments.length > 0 || !!message.media;
                const visual = message.visual ?? attachments.some(isVisual);
                const named = !mine && authors;
                const press = useLongPress(onSelect ? undefined : onMenu);
                const { moved, swipe } = useSwipe(onSelect ? undefined : onSwipe);
                const [toolsBelow, setToolsBelow] = React.useState(false);
                const measure = (target: HTMLElement) => {
                  const top = target.closest("[data-slot=message-scroller]")?.getBoundingClientRect().top ?? 0;
                  setToolsBelow(target.getBoundingClientRect().top - top < 36);
                };
                if (message.ephemeral) return <div data-slot="chat-ephemeral" role="note" className="mx-auto my-2 flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-full border border-outline bg-elevation-3 px-3 py-1.5"><EyeOff aria-hidden className="size-3.5 shrink-0" /><span className="typ-caption min-w-0">{typeof message.ephemeral === "object" && message.ephemeral.label ? message.ephemeral.label : <><span className="typ-caption-strong">Only you</span><span className="px-1.5 opacity-40">·</span>{message.text}</>}</span><IconButton label="Dismiss ephemeral message" size="sm" onClick={typeof message.ephemeral === "object" && message.ephemeral.onDismiss ? message.ephemeral.onDismiss : () => onDismissEphemeral?.(message.id)}><X /></IconButton></div>;
                return <article data-key={message.id} data-slot="chat-message" data-side={mine ? "outgoing" : "incoming"} data-marked={marked || undefined} aria-current={selected || undefined} aria-label={`${member?.name ?? "Member"}, ${message.time}`} tabIndex={-1} {...press} {...swipe} onPointerEnter={(event) => { if (event.pointerType === "mouse") measure(event.currentTarget); }} onFocus={(event) => { if (event.target.matches(":focus-visible")) measure(event.currentTarget); }} onClick={onSelect} onContextMenu={(event) => { if (!onMenu || onSelect || (event.target as HTMLElement).closest("a, video")) return; event.preventDefault(); onMenu(); }} onKeyDown={(event) => { const run = onSelect ?? onMenu; if (!run || event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return; event.preventDefault(); run(); }} className={cn("group/message relative grid min-w-0 grid-cols-[minmax(0,1fr)] items-start px-3 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)] sm:px-5", named && "grid-cols-[auto_minmax(0,1fr)] gap-x-2", (marked || selected) && "bg-ion-deep/15", "transition-colors duration-500", onSelect && "cursor-pointer [&_a]:pointer-events-none [&_button]:pointer-events-none", first ? "pt-3" : "pt-1", last && "pb-2")}>
                    {named && first ? <div data-slot="chat-message-header" className="col-start-2 row-start-1 flex min-w-0 items-center gap-1.5 px-1 pb-1">{onMember ? <button type="button" onClick={() => onMember(message.authorId)} className="typ-caption-strong truncate rounded-[3px] outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep">{member?.name ?? "Member"}</button> : <span className="typ-caption-strong">{member?.name ?? "Member"}</span>}{member?.badge}</div> : null}
                    {named ? <div className={cn("col-start-1 w-7", first ? "row-start-2" : "row-start-1")}>{first ? (member?.avatar ?? <Avatar name={member?.name ?? "Member"} size="sm" />) : null}</div> : null}
                    <div className={cn("col-start-1 row-start-2 flex min-w-0 flex-col gap-1", named && "col-start-2", named && !first && "row-start-1", mine && "items-end")} style={moved ? { transform: `translateX(${moved}px)` } : undefined}>
                      <div className={cn("relative flex w-full min-w-0 items-center gap-1", mine && "flex-row-reverse")}>
                        {message.widget !== undefined ? <div data-slot="chat-widget" className="w-full min-w-0">{renderWidget?.(message.widget, message) ?? <p className="typ-caption">This app cannot show this widget.</p>}</div> : <div data-slot="chat-message-bubble" data-tone={message.tone} data-attachment={attachments[0] ? attachmentKind(attachments[0]) : undefined} className={cn("typ-body relative min-w-0 shrink rounded-2xl leading-5 [overflow-wrap:anywhere]", visual ? "max-w-[min(24rem,100%)] overflow-hidden p-2" : "max-w-[83%] px-3.5 py-2.5", message.tone === "deleted" ? "border border-dashed border-outline typ-hint italic" : message.tone === "failed" ? "border border-destructive/50 bg-destructive/5" : mine ? "bg-[color-mix(in_srgb,var(--ion-deep)_20%,var(--neutral-800))]" : "bg-elevation-4", first && (mine ? "rounded-se-md" : "rounded-ss-md"))}>
                        {message.label ? <div data-slot="chat-message-label" className={cn("typ-caption mb-1 flex items-center gap-1 [&_svg]:size-3.5", visual && "px-1.5 pt-1")}>{message.label}</div> : null}
                        {quote ? <button type="button" data-slot="chat-reply-reference" onClick={() => jump(quote.id)} className={cn("typ-caption mb-2 flex min-w-0 items-start gap-1.5 rounded-r-md rounded-l-none border-l-2 px-2.5 py-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", mine ? "border-ink/25 bg-ink/[0.06] hover:bg-ink/[0.09]" : "border-ion-deep/40 bg-ink/[0.06] hover:bg-ink/[0.09]")}><Reply aria-hidden className="mt-0.5 size-3.5 shrink-0" /><span className="min-w-0"><span className="typ-caption-strong block">{quote.name}</span><span className="line-clamp-2">{quote.text}</span></span></button> : null}
                          {message.media ? <div className="min-w-0" inert={!!onSelect}>{message.media}</div> : attachments.length ? <div className="min-w-0" inert={!!onSelect}><ChatAttachments attachments={attachments} /></div> : null}
                          {message.text ? <div data-slot="chat-message-caption" className={cn(hasAttachments && (visual ? "px-3.5 pb-2 pt-4" : "px-0 pb-2 pt-4"))}>{message.disclosure || message.thinking ? <ChatMessageDisclosure disclosure={message.disclosure ?? { children: message.thinking }} /> : null}{typeof message.body === "string" ? <ChatMessageText text={message.body} long={message.long} /> : <div>{message.body}</div>}</div> : null}
                        </div>}
                        {tools !== undefined ? tools && !onSelect ? <div role="toolbar" aria-label="Message actions" data-slot="message-tools" className={cn("pointer-events-none absolute z-30 flex gap-0.5 rounded-md border border-outline bg-popover p-0.5 opacity-0 shadow-md group-hover/message:pointer-events-auto group-hover/message:opacity-100 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100 has-[[data-state=open]]:pointer-events-auto has-[[data-state=open]]:opacity-100 pointer-coarse:invisible", toolsBelow ? "top-full -mt-1.5" : "bottom-full -mb-1.5", mine ? "right-0" : "left-0")}>{tools}</div> : null : reactions ? <div role="toolbar" aria-label="Message actions" className="flex shrink-0 items-center gap-0.5 rounded-full bg-paper opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none max-sm:absolute max-sm:top-full max-sm:right-0 max-sm:z-20 max-sm:shadow-md">
                          <Popover><PopoverTrigger asChild><IconButton label="React to message"><Smile /></IconButton></PopoverTrigger><PopoverContent placement={mine ? "top-end" : "top-start"} size="auto" padding="sm"><div role="group" aria-label="Choose a reaction" className="flex gap-0.5">{["👍", "❤️", "😂", "😮", "🙏"].map((emoji) => <button key={emoji} type="button" aria-label={`React with ${emoji}`} onClick={() => onReaction?.(message.id, emoji)} className="typ-base grid size-8 place-items-center rounded-md outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep">{emoji}</button>)}</div></PopoverContent></Popover>
                          <IconButton label="Reply to message" onClick={onReply}><Reply /></IconButton>
                        </div> : null}
                      </div>
                      {message.actions?.length ? <div role="group" aria-label="Message options" className="mt-1 flex max-w-full flex-wrap gap-2 px-0.5">{message.actions.map((action) => <Button key={action.id} size="sm" variant={action.selected ? "selected" : "outline"} disabled={action.disabled} aria-pressed={action.selected ?? undefined} onClick={action.onClick ?? (() => onMessageAction?.(message.id, action.id))}>{action.icon}{action.label}</Button>)}</div> : null}
                      {message.reactions?.length ? <div className="flex flex-wrap gap-1 px-0.5">{message.reactions.map((reaction) => <Chip key={reaction.emoji} size="sm" selected={reaction.mine} aria-label={`${reaction.emoji} ${reaction.count}: ${reaction.names ?? "Members"}`} title={reaction.names} onClick={() => onReaction?.(message.id, reaction.emoji)}>{reaction.emoji}<span className="typ-caption tabular-nums">{reaction.count}</span></Chip>)}</div> : null}
                      {message.below}
                      <div className="typ-caption flex items-center gap-1 px-1">{message.meta}{message.dateTime || message.timeTitle ? <time dateTime={message.dateTime} title={message.timeTitle}>{message.time}</time> : <span>{message.time}</span>}{mine && message.delivery !== null ? <SentTicks state={message.delivery ?? "sent"} /> : null}</div>
                    </div>
                  </article>;
}

export interface ChatComposerFile {
  id: string;
  name: string;
  /** MIME type. */
  type?: string;
  size?: number;
  picture?: string;
}
export interface ChatComposerProps {
  /** Such as `Message Maya`. */
  label: string;
  placeholder?: string;
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  files?: ChatComposerFile[];
  /** Without it, there are no files. */
  onFiles?: (files: File[]) => void;
  onRemoveFile?: (id: string) => void;
  /** What is answered or changed. */
  quote?: { name: string; text: React.ReactNode; cancelLabel?: string };
  onCancelQuote?: () => void;
  /** Who can be mentioned with `@`. */
  names?: string[];
  commands?: ChatCommand[];
  onCommand?: (command: ChatCommand) => void;
  /** Arrow up while it is empty. */
  onRecall?: () => void;
  /** Buttons before the text, after the one for files. */
  start?: React.ReactNode;
  /** Immediately before the send button. */
  sendActions?: React.ReactNode;
  /** Instead of the send button while there is nothing to send, such as recording. */
  idleAction?: React.ReactNode;
  /** An existing message is changed. */
  editing?: boolean;
  /** Overrides whether the send/save button is enabled (e.g., editing a message with attachments). */
  canSend?: boolean;
  /** Below, such as "also send to the chat". */
  below?: React.ReactNode;
  /** Only this in the frame, such as a `VoiceRecording`. */
  bare?: React.ReactNode;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

/** Where a message of a `ChatThread` is written. The draft belongs to whoever uses it. */
export function ChatComposer({ label, placeholder, value, onChange, onSend, files = [], onFiles, onRemoveFile, quote, onCancelQuote, names = [], commands = [], onCommand, onRecall, start, sendActions, idleAction, editing, canSend, below, bare, inputRef }: ChatComposerProps) {
  const fileInput = React.useRef<HTMLInputElement>(null);
  const own = React.useRef<HTMLTextAreaElement>(null);
  const field = inputRef ?? own;
  const [mention, setMention] = React.useState<{ from: number; to: number }>();
  if (bare) return <ComposerPlace wide><div data-slot="chat-composer-bare" className="rounded-[14px] border border-outline bg-elevation-2">{bare}</div></ComposerPlace>;
  const look = (text: string, cursor: number) => {
    const word = names.length ? text.slice(0, cursor).match(/(?:^|[^\p{L}\p{N}])@([\p{L}\p{N}._ -]{0,30})$/u)?.[1] : undefined;
    // After a whole name and a space, it is over.
    setMention(word !== undefined && !names.some((name) => word.startsWith(`${name} `)) ? { from: cursor - word.length, to: cursor } : undefined);
  };
  const word = mention ? value.slice(mention.from, mention.to).toLowerCase() : undefined;
  const people = word === undefined ? [] : names.filter((name) => name.toLowerCase().split(/\s+/).some((_, i, all) => all.slice(i).join(" ").startsWith(word))).slice(0, 6);
  const commandQuery = value.startsWith("/") && !value.slice(1).includes(" ") ? value.slice(1).toLowerCase() : undefined;
  const found = commandQuery === undefined ? [] : commands.filter((command) => command.name.toLowerCase().includes(commandQuery));
  const ready = canSend ?? (!!value.trim() || (!editing && files.length > 0));
  return <ComposerPlace wide>
    <Composer
      layout="adaptive" label={label} placeholder={placeholder ?? `${label}…`} value={value} inputRef={field}
      onChange={(text, cursor) => { onChange(text); look(text, cursor); }}
      suggestions={people.length ? people.map((name) => ({ id: name, name })) : found.map((command) => ({ id: command.name, name: `/${command.name}`, description: command.description, icon: command.icon }))}
      suggestionsLabel={people.length ? "People" : "Commands"}
      onCloseSuggestions={() => setMention(undefined)}
      onPick={(suggestion) => {
        if (mention && people.length) {
          const end = mention.from + suggestion.id.length + 1;
          onChange(`${value.slice(0, mention.from)}${suggestion.id} ${value.slice(mention.to)}`);
          setMention(undefined);
          requestAnimationFrame(() => field.current?.setSelectionRange(end, end));
          return;
        }
        const command = commands.find((item) => item.name === suggestion.id);
        if (!command) return;
        onChange(command.insert ?? "");
        onCommand?.(command);
      }}
      onSend={() => { if (ready) onSend(); }}
      onRecall={onRecall}
      onFiles={onFiles}
      onEscape={quote && onCancelQuote ? onCancelQuote : undefined}
      above={quote || files.length ? <>
        {quote ? <QuoteBox name={quote.name} action={<IconButton label={quote.cancelLabel ?? "Cancel reply"} size="sm" onClick={onCancelQuote}><X /></IconButton>}>{quote.text}</QuoteBox> : null}
        {files.length ? <div data-slot="chat-attachments" className="flex gap-2 overflow-x-auto overscroll-x-contain p-0.5 [&>[data-slot=file-card]]:shrink-0">{files.map((file) => <FileCard key={file.id} name={file.name} kind={file.type || "application/octet-stream"} size={file.size} picture={file.picture} actions={<IconButton label={`Remove ${file.name}`} size="sm" onClick={() => onRemoveFile?.(file.id)}><X /></IconButton>} />)}</div> : null}
      </> : undefined}
      start={onFiles || start ? <>
        {onFiles ? <><input ref={fileInput} type="file" multiple className="sr-only" aria-label="Choose attachments" onChange={(event) => { onFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} /><IconButton label="Attach files" onClick={() => fileInput.current?.click()}><Paperclip /></IconButton></> : null}
        {start}
      </> : undefined}
      end={<>{sendActions}{!ready && !editing && idleAction ? idleAction : <Button aria-label={editing ? "Save message" : "Send message"} title={editing ? "Save message" : "Send message"} variant="primary" size="iconMd" className="rounded-full" disabled={!ready} onClick={onSend}>{editing ? <Check /> : <ArrowUp />}</Button>}</>}
    />
    {below ? <div className="px-2">{below}</div> : null}
  </ComposerPlace>;
}

/** A single complete conversation: header, grouped messages, and composer. */
export function ChatThread({ conversation: active, viewerId, onSend, onReaction, onMessageAction, onCall, onBack, onShowInbox, onShowDetails, showDetailsButton = true, composerOnly = false, onDraftChange, initialDraft = "", footer, sendActions, commands = [], onCommand, onDismissEphemeral, renderWidget, className, header, banner, content, composer, authors = true, onMember, goTo: wanted, before = false, after = false, onStart, onEnd, onSeen, onNewest, news = 0, onJump, marked, selected, onSelect, messageTools, onMessageMenu, onMessageSwipe, controls: { calls = true, menu = true, attachments: files = true, reactions = true } = {}, actions, variant = "card"}: ChatThreadProps) {
  const [draft, setDraft] = React.useState(initialDraft);
  const [attachments, setAttachments] = React.useState<File[]>([]);
  const [replyTo, setReplyTo] = React.useState<string>();
  const [membersOpen, setMembersOpen] = React.useState(false);
  const [goTo, setGoTo] = React.useState<{ key: string; where: "center" | "top"; turn: number }>();
  const turn = React.useRef(0);
  const replied = active.messages.find((message) => message.id === replyTo);
  const activeMessages = active.messages;
  const dateGroups = activeMessages.reduce<{ date: string; messages: { message: ChatMessage; index: number }[] }[]>((groups, message, index) => {
    const date = message.date ?? "Today";
    const group = groups.at(-1);
    if (group?.date === date) group.messages.push({ message, index });
    else groups.push({ date, messages: [{ message, index }] });
    return groups;
  }, []);
  const lastId = React.useRef(active.id);
  if (lastId.current !== active.id) {
    lastId.current = active.id;
    setDraft(initialDraft);
    onDraftChange?.(initialDraft);
    setAttachments([]);
    setReplyTo(undefined);
  }
  React.useEffect(() => setGoTo({ ...(wanted ?? { key: "end", where: "center" as const }), turn: ++turn.current }), [active.id]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (wanted) setGoTo({ ...wanted, turn: ++turn.current }); }, [wanted?.turn]); // eslint-disable-line react-hooks/exhaustive-deps
  const jump = (key: string) => setGoTo({ key, where: "center", turn: ++turn.current });
  const send = () => {
    if (!draft.trim() && !attachments.length) return;
    onSend({ conversationId: active.id, text: draft.trim(), attachments, replyTo });
    setDraft("");
    onDraftChange?.("");
    setAttachments([]);
    setReplyTo(undefined);
  };
  const addFiles = (files: File[]) => setAttachments((current) => [...current, ...files]);
  const showDetails = onShowDetails ?? (() => setMembersOpen(true));
  const members = (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-center gap-2 border-b border-outline pb-5 text-center">
        {active.avatar ?? <Avatar name={active.title} size="xl" shape="square" />}
        <div><h3 className="typ-heading-4">{active.title}</h3><p className="typ-body-muted mt-1">{active.description ?? `${active.members.length} members`}</p></div>
        {calls ? <div className="mt-2 flex gap-2"><Button size="sm" variant="secondary" onClick={() => onCall?.("audio")}><Phone /> Call</Button><Button size="sm" variant="secondary" onClick={() => onCall?.("video")}><Video /> Video</Button></div> : null}
      </div>
      <section aria-label="Conversation members">
        <div className="mb-2 flex items-center justify-between"><h3 className="typ-caption-strong uppercase tracking-wide">Members</h3><Badge size="sm">{active.members.length}</Badge></div>
        <div className="flex flex-col gap-1">{active.members.map((member) => <div key={member.id} className="flex items-center gap-3 rounded-md px-2 py-2">{member.avatar ?? <Avatar name={member.name} status={member.status} />}<div className="min-w-0 flex-1"><p className="typ-body-bold truncate">{member.name}{member.id === viewerId ? " (you)" : ""}</p><p className="typ-caption truncate">{member.role ?? (member.status === "online" ? "Online" : "Member")}</p></div></div>)}</div>
      </section>
      {files ? <section aria-label="Shared content"><h3 className="typ-caption-strong mb-2 uppercase tracking-wide">Shared</h3><div className="typ-body flex w-full items-center gap-3 rounded-md border border-outline bg-elevation-4 p-3"><FileText className="size-5 shrink-0" /><span className="min-w-0 flex-1"><span className="typ-body-bold block truncate">Launch checklist.md</span><span className="typ-caption block">Shared in this conversation</span></span></div></section> : null}
    </div>
  );
  return (
    <section data-slot="chat-thread" data-composer-only={composerOnly || undefined} aria-label={`Conversation with ${active.title}`} className={cn("flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper", variant === "card" && "rounded-sm border border-outline", className)}>
      {composerOnly ? null : header !== undefined ? header : <header data-slot="chat-conversation-header" className="flex min-h-16 shrink-0 items-center gap-2 border-b border-outline bg-paper px-3 sm:px-5">
        {onShowInbox ? <IconButton label="Show conversations" className="md:hidden" onClick={onShowInbox}><ChevronLeft /></IconButton> : onBack ? <IconButton label="Back to conversations" onClick={onBack}><ChevronLeft /></IconButton> : null}
        <button type="button" aria-label={`View ${active.title} details`} onClick={showDetails} className="flex min-w-0 flex-1 basis-0 items-center gap-3 rounded-sm p-1 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep">
          {active.avatar ?? <Avatar name={active.title} shape="square" />}
          <span className="block min-w-0"><span className="typ-body-bold block truncate">{active.title}</span><span className="typ-caption block truncate">{active.description ?? `${active.members.length} members`}</span></span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">{actions}{calls ? <><IconButton label="Start audio call" className="hidden sm:inline-flex" onClick={() => onCall?.("audio")}><Phone /></IconButton><IconButton label="Start video call" className="hidden sm:inline-flex" onClick={() => onCall?.("video")}><Video /></IconButton></> : null}{showDetailsButton ? <IconButton label="View conversation members" className="xl:hidden" onClick={showDetails}><Users /></IconButton> : null}{menu ? <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Conversation actions"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>{active.title}</DropdownMenuLabel><DropdownMenuItem><Pin /> Pin conversation</DropdownMenuItem><DropdownMenuItem><BellOff /> Mute notifications</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem variant="destructive"><Archive /> Archive conversation</DropdownMenuItem></DropdownMenuContent></DropdownMenu> : null}</div>
      </header>}
      {composerOnly ? null : banner}
      {composerOnly ? null : <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {content ?? (activeMessages.length ? <MessageScroller label={`Messages in ${active.title}`} before={before} after={after} onStart={onStart ?? (() => undefined)} onEnd={onEnd ?? (() => undefined)} goTo={goTo} onSeen={onSeen} onNewest={onNewest ?? (() => jump("end"))} news={news}>
              {dateGroups.map((group, groupIndex) => <div key={group.date + groupIndex} data-slot="chat-date-group" className="flex flex-col pt-2">
                <div data-slot="chat-date-pill" className="pointer-events-none sticky top-2 z-20 mx-auto mb-3 flex h-6 w-fit items-center justify-center rounded-full border border-outline bg-popover px-2.5 shadow-sm"><span className="typ-caption-strong">{group.date}</span></div>
                {group.messages.map(({ message, index }) => {
                if (message.notice) return <div key={message.id} data-key={message.id} data-slot="chat-notice" className="flex flex-col py-2"><ChatDivider tone={message.notice === "new" ? "new" : "normal"}>{message.body}</ChatDivider></div>;
                return <ChatMessageRow key={message.id} message={message} previous={activeMessages[index - 1]} next={activeMessages[index + 1]} conversation={active} viewerId={viewerId} reactions={reactions} authors={authors} marked={marked === message.id} selected={!!selected?.includes(message.id)} onSelect={selected?.length && onSelect && message.tone !== "deleted" ? () => onSelect(message.id) : undefined} jump={onJump ?? jump} onReply={() => setReplyTo(message.id)} onReaction={onReaction} onMessageAction={onMessageAction} onDismissEphemeral={onDismissEphemeral} renderWidget={renderWidget} onMember={onMember} tools={messageTools?.(message)} onMenu={onMessageMenu && message.tone !== "deleted" ? () => onMessageMenu(message.id) : undefined} onSwipe={onMessageSwipe && message.tone !== "deleted" ? () => onMessageSwipe(message.id) : undefined} />;
                })}
              </div>)}
            </MessageScroller> : <div className="grid min-h-0 flex-1 place-items-center p-6 text-center"><div><MessageCircle aria-hidden className="mx-auto mb-3 size-7" /><h3 className="typ-heading-5">Start the conversation</h3><p className="typ-body-muted mt-1">Write the first message to {active.title}.</p></div></div>)}
      </div>}
            <div className="shrink-0">
              {active.typing ? <div role="status" data-slot="chat-typing-indicator" className="typ-caption flex items-center gap-2.5 px-4 pb-2"><span aria-hidden className="flex origin-bottom-left items-center gap-1 rounded-2xl rounded-es-md bg-elevation-4 px-3 py-3.5">{[0, 1, 2].map((dot) => <span key={dot} className="chat-typing-dot block size-1.5 rounded-full bg-ink-muted" style={{ animationDelay: `${dot * 160}ms` }} />)}</span><span className="min-w-0">{active.typing}</span></div> : null}
              {composer ?? <ChatComposer label={`Message ${active.title}`} value={draft} onChange={(text) => { setDraft(text); onDraftChange?.(text); }} onSend={send} commands={commands} onCommand={onCommand} files={attachments.map((file, index) => ({ id: String(index), name: file.name, type: file.type, size: file.size }))} onFiles={files ? addFiles : undefined} onRemoveFile={(id) => setAttachments((current) => current.filter((_, i) => String(i) !== id))} quote={replied ? { name: active.members.find((member) => member.id === replied.authorId)?.name ?? "Message", text: replied.text ?? "Message" } : undefined} onCancelQuote={() => setReplyTo(undefined)} sendActions={sendActions} />}
              {footer ? <footer data-slot="chat-thread-footer" className="typ-caption flex items-center justify-between gap-3 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer> : null}
            </div>
      <Drawer open={membersOpen} onOpenChange={setMembersOpen} title="Conversation details" side="right" className="w-[min(22rem,calc(100vw-2rem))]">{members}</Drawer>
    </section>
  );
}
