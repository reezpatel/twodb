import * as React from "react";
import { ArrowUp, Archive, BellOff, ChevronDown, ChevronLeft, ChevronUp, EyeOff, FileText, MessageCircle, MoreHorizontal, Paperclip, Phone, Pin, Reply, Smile, Users, Video, X } from "lucide-react";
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
import { cn } from "../src/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./dropdown-menu";

export interface ChatMember {
  id: string;
  name: string;
  status?: "online" | "busy" | "away" | "offline";
  role?: string;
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
  date?: string;
  delivery?: "waiting" | "sent" | "arrived" | "read" | "failed";
  replyTo?: string;
  reactions?: ChatReaction[];
  attachment?: ChatAttachment;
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
}

function attachmentKind(attachment: ChatAttachment): ChatAttachmentKind {
  if (attachment.kind) return attachment.kind;
  if (attachment.type?.startsWith("image/")) return "image";
  if (attachment.type?.startsWith("video/")) return "video";
  if (attachment.type?.startsWith("audio/")) return "audio";
  return "file";
}

function ChatAttachmentView({ attachment }: { attachment: ChatAttachment }) {
  const kind = attachmentKind(attachment);
  const [open, setOpen] = React.useState(false);
  const visual = kind === "image" || kind === "video";
  if (visual) return <>
    <MediaGrid items={[{ id: attachment.name, name: attachment.name, kind: kind === "image" ? "picture" : "video", src: kind === "video" ? attachment.poster : attachment.src, blurred: kind === "video" ? attachment.poster : undefined, width: attachment.width, height: attachment.height, millis: attachment.duration, onOpen: () => setOpen(true) }]} />
    {open ? <MediaViewer item={{ id: attachment.name, name: attachment.name, kind: kind === "image" ? "picture" : "video", src: attachment.src, width: attachment.width, height: attachment.height }} title={attachment.name} description={attachment.detail} onClose={() => setOpen(false)} /> : null}
  </>;
  return <div data-slot={`chat-${kind}-attachment`} className="min-w-0">
    {kind === "audio" ? <div className="min-w-0"><p className="typ-body-bold mb-2 truncate">{attachment.name}</p><VoicePlayer load={async () => attachment.src ?? ""} millis={attachment.duration ?? 0} loudness={attachment.loudness ?? []} disabled={!attachment.src} /></div> : <FileCard name={attachment.name} kind={attachment.type ?? "application/octet-stream"} size={attachment.size} detail={attachment.detail} appearance="raised" picture={attachment.poster} onOpen={attachment.src ? () => { const link = document.createElement("a"); link.href = attachment.src!; link.download = attachment.name; link.click(); } : undefined} />}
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

/** A single complete conversation: header, grouped messages, and composer. */
export function ChatThread({ conversation: active, viewerId, onSend, onReaction, onMessageAction, onCall, onBack, onShowInbox, onShowDetails, showDetailsButton = true, composerOnly = false, onDraftChange, initialDraft = "", footer, sendActions, commands = [], onCommand, onDismissEphemeral, renderWidget, className , controls: { calls = true, menu = true, attachments: files = true, reactions = true } = {}, actions, variant = "card"}: ChatThreadProps) {
  const [draft, setDraft] = React.useState(initialDraft);
  const [attachments, setAttachments] = React.useState<File[]>([]);
  const [replyTo, setReplyTo] = React.useState<string>();
  const [membersOpen, setMembersOpen] = React.useState(false);
  const [goTo, setGoTo] = React.useState<{ key: string; where: "center" | "top"; turn: number }>();
  const turn = React.useRef(0);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const commandQuery = draft.startsWith("/") && !draft.slice(1).includes(" ") ? draft.slice(1).toLowerCase() : undefined;
  const commandSuggestions = commandQuery === undefined ? [] : commands.filter((command) => command.name.toLowerCase().includes(commandQuery)).map((command) => ({ id: command.name, name: `/${command.name}`, description: command.description, icon: command.icon }));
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
  React.useEffect(() => setGoTo({ key: "end", where: "center", turn: ++turn.current }), [active.id]);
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
        <div className="flex flex-col gap-1">{active.members.map((member) => <div key={member.id} className="flex items-center gap-3 rounded-md px-2 py-2"><Avatar name={member.name} status={member.status} /><div className="min-w-0 flex-1"><p className="typ-body-bold truncate">{member.name}{member.id === viewerId ? " (you)" : ""}</p><p className="typ-caption truncate">{member.role ?? (member.status === "online" ? "Online" : "Member")}</p></div></div>)}</div>
      </section>
      {files ? <section aria-label="Shared content"><h3 className="typ-caption-strong mb-2 uppercase tracking-wide">Shared</h3><div className="typ-body flex w-full items-center gap-3 rounded-md border border-outline bg-elevation-4 p-3"><FileText className="size-5 shrink-0" /><span className="min-w-0 flex-1"><span className="typ-body-bold block truncate">Launch checklist.md</span><span className="typ-caption block">Shared in this conversation</span></span></div></section> : null}
    </div>
  );
  return (
    <section data-slot="chat-thread" data-composer-only={composerOnly || undefined} aria-label={`Conversation with ${active.title}`} className={cn("flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper", variant === "card" && "rounded-sm border border-outline", className)}>
      {composerOnly ? null : <header data-slot="chat-conversation-header" className="flex min-h-16 shrink-0 items-center gap-2 border-b border-outline bg-paper px-3 sm:px-5">
        {onShowInbox ? <IconButton label="Show conversations" className="md:hidden" onClick={onShowInbox}><ChevronLeft /></IconButton> : onBack ? <IconButton label="Back to conversations" onClick={onBack}><ChevronLeft /></IconButton> : null}
        <button type="button" aria-label={`View ${active.title} details`} onClick={showDetails} className="flex min-w-0 flex-1 basis-0 items-center gap-3 rounded-sm p-1 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep">
          {active.avatar ?? <Avatar name={active.title} shape="square" />}
          <span className="block min-w-0"><span className="typ-body-bold block truncate">{active.title}</span><span className="typ-caption block truncate">{active.description ?? `${active.members.length} members`}</span></span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">{actions}{calls ? <><IconButton label="Start audio call" className="hidden sm:inline-flex" onClick={() => onCall?.("audio")}><Phone /></IconButton><IconButton label="Start video call" className="hidden sm:inline-flex" onClick={() => onCall?.("video")}><Video /></IconButton></> : null}{showDetailsButton ? <IconButton label="View conversation members" className="xl:hidden" onClick={showDetails}><Users /></IconButton> : null}{menu ? <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Conversation actions"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>{active.title}</DropdownMenuLabel><DropdownMenuItem><Pin /> Pin conversation</DropdownMenuItem><DropdownMenuItem><BellOff /> Mute notifications</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem variant="destructive"><Archive /> Archive conversation</DropdownMenuItem></DropdownMenuContent></DropdownMenu> : null}</div>
      </header>}
      {composerOnly ? null : <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            {activeMessages.length ? <MessageScroller label={`Messages in ${active.title}`} before={false} after={false} onStart={() => undefined} onEnd={() => undefined} goTo={goTo} onNewest={() => jump("end")}>
              {dateGroups.map((group, groupIndex) => <div key={group.date + groupIndex} data-slot="chat-date-group" className="flex flex-col pt-2">
                <div data-slot="chat-date-pill" className="pointer-events-none sticky top-2 z-20 mx-auto mb-3 flex h-6 w-fit items-center justify-center rounded-full border border-outline bg-popover px-2.5 shadow-sm"><span className="typ-caption-strong">{group.date}</span></div>
                {group.messages.map(({ message, index }) => {
                const member = active.members.find((person) => person.id === message.authorId);
                const mine = message.authorId === viewerId;
                const previous = activeMessages[index - 1];
                const next = activeMessages[index + 1];
                const first = !previous || previous.authorId !== message.authorId || previous.date !== message.date;
                const last = !next || next.authorId !== message.authorId || next.date !== message.date;
                const reply = active.messages.find((candidate) => candidate.id === message.replyTo);
                const replyAuthor = active.members.find((person) => person.id === reply?.authorId);
                if (message.ephemeral) return <div key={message.id} data-slot="chat-ephemeral" role="note" className="mx-auto my-2 flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-full border border-outline bg-elevation-3 px-3 py-1.5"><EyeOff aria-hidden className="size-3.5 shrink-0" /><span className="typ-caption min-w-0">{typeof message.ephemeral === "object" && message.ephemeral.label ? message.ephemeral.label : <><span className="typ-caption-strong">Only you</span><span className="px-1.5 opacity-40">·</span>{message.text}</>}</span><IconButton label="Dismiss ephemeral message" size="sm" onClick={typeof message.ephemeral === "object" && message.ephemeral.onDismiss ? message.ephemeral.onDismiss : () => onDismissEphemeral?.(message.id)}><X /></IconButton></div>;
                return <React.Fragment key={message.id}>
                  <article data-key={message.id} data-slot="chat-message" data-side={mine ? "outgoing" : "incoming"} aria-label={`${member?.name ?? "Member"}, ${message.time}`} tabIndex={-1} className={cn("group/message relative grid min-w-0 grid-cols-[minmax(0,1fr)] items-start px-3 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)] sm:px-5", !mine && "grid-cols-[auto_minmax(0,1fr)] gap-x-2", first ? "pt-3" : "pt-1", last && "pb-2")}>
                    {!mine && first ? <div data-slot="chat-message-header" className="col-start-2 row-start-1 px-1 pb-1"><span className="typ-caption-strong">{member?.name ?? "Member"}</span></div> : null}
                    {!mine ? <div className={cn("col-start-1 w-7", first ? "row-start-2" : "row-start-1")}>{first ? <Avatar name={member?.name ?? "Member"} size="sm" /> : null}</div> : null}
                    <div className={cn("col-start-1 row-start-2 flex min-w-0 flex-col gap-1", !mine && "col-start-2", !mine && !first && "row-start-1", mine && "items-end")}>
                      <div className={cn("flex w-full min-w-0 items-center gap-1", mine && "flex-row-reverse")}>
                        {message.widget !== undefined ? <div data-slot="chat-widget" className="w-full min-w-0">{renderWidget?.(message.widget, message) ?? <p className="typ-caption">This app cannot show this widget.</p>}</div> : <div data-slot="chat-message-bubble" data-attachment={message.attachment ? attachmentKind(message.attachment) : undefined} className={cn("typ-body relative min-w-0 shrink leading-5 [overflow-wrap:anywhere]", !message.attachment && "max-w-[83%] rounded-2xl px-3.5 py-2.5", !message.attachment && (mine ? "bg-[color-mix(in_srgb,var(--ion-deep)_20%,var(--neutral-800))] typ-body" : "bg-elevation-4"), first && (mine ? "rounded-se-md" : "rounded-ss-md"), message.attachment && (attachmentKind(message.attachment) === "image" || attachmentKind(message.attachment) === "video" ? "max-w-[min(24rem,100%)] overflow-hidden rounded-2xl p-2" : "max-w-[83%] rounded-2xl px-3.5 py-2.5"), message.attachment && (mine ? "bg-[color-mix(in_srgb,var(--ion-deep)_20%,var(--neutral-800))] typ-body" : "bg-elevation-4"))}>
                          {reply ? <button type="button" data-slot="chat-reply-reference" onClick={() => jump(reply.id)} className={cn("typ-caption mb-2 flex min-w-0 items-start gap-1.5 rounded-r-md rounded-l-none border-l-2 px-2.5 py-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", mine ? "border-ink/25 bg-ink/[0.06] hover:bg-ink/[0.09]" : "border-ion-deep/40 bg-ink/[0.06] hover:bg-ink/[0.09]")}><Reply aria-hidden className="mt-0.5 size-3.5 shrink-0" /><span className="min-w-0"><span className="typ-caption-strong block">{mine && reply.authorId === viewerId ? "You" : replyAuthor?.name ?? "Member"}</span><span className="line-clamp-2">{reply.text ?? reply.body}</span></span></button> : null}
                          {message.attachment ? <ChatAttachmentView attachment={message.attachment} /> : null}
                          {message.text ? <div data-slot="chat-message-caption" className={cn(message.attachment && (attachmentKind(message.attachment) === "image" || attachmentKind(message.attachment) === "video" ? "px-3.5 pb-2 pt-4" : "px-0 pb-2 pt-4"))}>{message.disclosure || message.thinking ? <ChatMessageDisclosure disclosure={message.disclosure ?? { children: message.thinking }} /> : null}{typeof message.body === "string" ? <ChatMessageText text={message.body} long={message.long} /> : <div>{message.body}</div>}</div> : null}
                        </div>}
                        {reactions ? <div role="toolbar" aria-label="Message actions" className="flex shrink-0 items-center gap-0.5 rounded-full bg-paper opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none max-sm:absolute max-sm:top-full max-sm:right-0 max-sm:z-20 max-sm:shadow-md">
                          <Popover><PopoverTrigger asChild><IconButton label="React to message"><Smile /></IconButton></PopoverTrigger><PopoverContent placement={mine ? "top-end" : "top-start"} size="auto" padding="sm"><div role="group" aria-label="Choose a reaction" className="flex gap-0.5">{["👍", "❤️", "😂", "😮", "🙏"].map((emoji) => <button key={emoji} type="button" aria-label={`React with ${emoji}`} onClick={() => onReaction?.(message.id, emoji)} className="typ-base grid size-8 place-items-center rounded-md outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep">{emoji}</button>)}</div></PopoverContent></Popover>
                          <IconButton label="Reply to message" onClick={() => setReplyTo(message.id)}><Reply /></IconButton>
                        </div> : null}
                      </div>
                      {message.actions?.length ? <div role="group" aria-label="Message options" className="mt-1 flex max-w-full flex-wrap gap-2 px-0.5">{message.actions.map((action) => <Button key={action.id} size="sm" variant={action.selected ? "selected" : "outline"} disabled={action.disabled} aria-pressed={action.selected ?? undefined} onClick={action.onClick ?? (() => onMessageAction?.(message.id, action.id))}>{action.icon}{action.label}</Button>)}</div> : null}
                      {message.reactions?.length ? <div className="flex flex-wrap gap-1 px-0.5">{message.reactions.map((reaction) => <Chip key={reaction.emoji} size="sm" selected={reaction.mine} aria-label={`${reaction.emoji} ${reaction.count}: ${reaction.names ?? "Members"}`} onClick={() => onReaction?.(message.id, reaction.emoji)}>{reaction.emoji}<span className="typ-caption tabular-nums">{reaction.count}</span></Chip>)}</div> : null}
                      <div className="typ-caption flex items-center gap-1 px-1"><span>{message.time}</span>{mine ? <SentTicks state={message.delivery ?? "sent"} /> : null}</div>
                    </div>
                  </article>
                </React.Fragment>;
                })}
              </div>)}
            </MessageScroller> : composerOnly ? null : <div className="grid min-h-0 flex-1 place-items-center p-6 text-center"><div><MessageCircle aria-hidden className="mx-auto mb-3 size-7" /><h3 className="typ-heading-5">Start the conversation</h3><p className="typ-body-muted mt-1">Write the first message to {active.title}.</p></div></div>}
      </main>}
            <div className="shrink-0">
              {active.typing ? <div role="status" data-slot="chat-typing-indicator" className="typ-caption flex items-center gap-2.5 px-4 pb-2"><span aria-hidden className="flex origin-bottom-left items-center gap-1 rounded-2xl rounded-es-md bg-elevation-4 px-3 py-3.5">{[0, 1, 2].map((dot) => <span key={dot} className="chat-typing-dot block size-1.5 rounded-full bg-ink-muted" style={{ animationDelay: `${dot * 160}ms` }} />)}</span><span className="min-w-0">{active.typing}</span></div> : null}
              <ComposerPlace wide><Composer layout="adaptive" label={`Message ${active.title}`} placeholder={`Message ${active.title}…`} value={draft} onChange={(text) => { setDraft(text); onDraftChange?.(text); }} suggestions={commandSuggestions} suggestionsLabel="Commands" onPick={(suggestion) => { const command = commands.find((item) => item.name === suggestion.id); if (!command) return; setDraft(command.insert ?? ""); onCommand?.(command); }} onSend={send} onFiles={files ? addFiles : undefined} onEscape={() => { if (replyTo) setReplyTo(undefined); }} above={replyTo || attachments.length ? <>{replyTo ? <QuoteBox name={active.members.find((member) => member.id === active.messages.find((message) => message.id === replyTo)?.authorId)?.name ?? "Message"} action={<IconButton label="Cancel reply" size="sm" onClick={() => setReplyTo(undefined)}><X /></IconButton>}>{active.messages.find((message) => message.id === replyTo)?.text ?? "Message"}</QuoteBox> : null}{attachments.length ? <div data-slot="chat-attachments" className="flex gap-2 overflow-x-auto overscroll-x-contain p-0.5 [&>[data-slot=file-card]]:shrink-0">{attachments.map((file, index) => <FileCard key={`${file.name}-${index}`} name={file.name} kind={file.type || "application/octet-stream"} size={file.size} actions={<IconButton label={`Remove ${file.name}`} size="sm" onClick={() => setAttachments((current) => current.filter((_, i) => i !== index))}><X /></IconButton>} />)}</div> : null}</> : undefined} start={files ? <><input ref={fileInput} type="file" multiple className="sr-only" aria-label="Choose attachments" onChange={(event) => { addFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} /><IconButton label="Attach files" onClick={() => fileInput.current?.click()}><Paperclip /></IconButton></> : undefined} end={<>{sendActions}<Button aria-label="Send message" title="Send message" variant="primary" size="iconMd" className="rounded-full" disabled={!draft.trim() && !attachments.length} onClick={send}><ArrowUp /></Button></>} /></ComposerPlace>
              {footer ? <footer data-slot="chat-thread-footer" className="typ-caption flex items-center justify-between gap-3 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer> : null}
            </div>
      <Drawer open={membersOpen} onOpenChange={setMembersOpen} title="Conversation details" side="right" className="w-[min(22rem,calc(100vw-2rem))]">{members}</Drawer>
    </section>
  );
}
