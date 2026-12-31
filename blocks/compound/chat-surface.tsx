import * as React from "react";
import { CheckCheck, FileText, Phone, Plus, Search, Video } from "lucide-react";
import { Avatar } from "../src/avatar";
import { Badge } from "../src/badge";
import { Button } from "../src/button";
import { Drawer } from "../src/drawer";
import { IconButton } from "../src/icon-button";
import { Input } from "../src/input";
import { ChatRow } from "../src/chat-row";
import { ChatThread, type ChatCommand, type ChatConversation, type ChatSend, type ChatThreadControls } from "./chat-thread";
import { cn } from "../src/utils";
export type { ChatCommand, ChatConversation, ChatMember, ChatMessage, ChatReaction, ChatSend, ChatThreadProps } from "./chat-thread";

export interface ChatSurfaceConversation extends ChatConversation {
  unread?: number;
  pinned?: boolean;
  muted?: boolean;
  /** Optional app-owned grouping or labels, e.g. for filtering without another data map. */
  labels?: string[];
}

export type ChatSurfaceSend = ChatSend;

export interface ChatSurfaceProps {
  conversations: ChatSurfaceConversation[];
  activeId: string;
  viewerId: string;
  onSelect: (id: string) => void;
  onSend: (message: ChatSurfaceSend) => void;
  onReaction?: (messageId: string, emoji: string) => void;
  onMessageAction?: (messageId: string, actionId: string) => void;
  commands?: ChatCommand[];
  onCommand?: (command: ChatCommand) => void;
  onDismissEphemeral?: (messageId: string) => void;
  renderWidget?: React.ComponentProps<typeof ChatThread>["renderWidget"];
  onCall?: (kind: "audio" | "video") => void;
  /** Called when Back is pressed while the conversation list is disabled. */
  onBack?: () => void;
  label?: string;
  className?: string;
  /** Replaces the normal conversation list, for a single-chat embedding. */
  hideInbox?: boolean;
  /** Turns off member details, or the complete details column and its button. */
  details?: boolean;
  /** `flush` fills an existing split view without another frame around it. */
  variant?: "card" | "flush";
  /** Shared with each conversation, e.g. no calls or reactions for SMS. */
  controls?: ChatThreadControls;
  /** Below the composer, such as which SIM or connected phone will send. */
  footer?: React.ReactNode;
  /** Extra controls immediately before the send button. */
  sendActions?: React.ReactNode;
  /** Extra actions in the conversation header. */
  actions?: React.ReactNode;
  /** Replaces the generic conversation list toolbar. */
  inboxActions?: React.ReactNode;
  /** A list item may use a persisted thread preview instead of loading its messages. */
  conversationPreview?: (conversation: ChatSurfaceConversation) => { text: React.ReactNode; time?: string };
  /** Called near the end of the conversation list, such as for its next page. */
  onInboxEnd?: () => void;
  /** Below the list, such as a page loading indicator. */
  inboxFooter?: React.ReactNode;
  /** Only the composer of a single-chat embedding; the app supplies its own history. */
  composerOnly?: boolean;
  /** Persist or measure the composer draft. */
  onDraftChange?: (text: string) => void;
  /** An app-owned draft restored when the composer is opened. */
  initialDraft?: string;
  /** A split inbox and conversation; a small screen shows one, with the inbox in a drawer. */
  split?: boolean;
  /** A slot beside the inbox, such as the real message history and composer. */
  conversation?: React.ReactNode;
  /** The selected conversation's real history and actions. */
  threadContent?: React.ReactNode;
  /** Only the searchable inbox; the app supplies the selected conversation beside it. */
  inboxOnly?: boolean;
}

/** A complete chat workspace. Data and persistence stay in the calling app. */
export function ChatSurface({ conversations, activeId, viewerId, onSelect, onSend, onReaction, onMessageAction, commands, onCommand, onDismissEphemeral, renderWidget, onCall, onBack, label = "Conversations", className, hideInbox = false, details = true, variant = "card", controls, footer, sendActions, actions, inboxActions, conversationPreview, onInboxEnd, inboxFooter, composerOnly = false, onDraftChange, initialDraft = "", inboxOnly = false, split = false, conversation, threadContent }: ChatSurfaceProps) {
  const active = threadContent !== undefined ? conversations.find((conversation) => conversation.id === activeId) : (conversations.find((conversation) => conversation.id === activeId) ?? conversations[0]);
  const [query, setQuery] = React.useState("");
  const [inboxOpen, setInboxOpen] = React.useState(false);
  const listEnd = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const element = listEnd.current;
    if (!element || !onInboxEnd || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) onInboxEnd(); });
    observer.observe(element);
    return () => observer.disconnect();
  }, [onInboxEnd]);
  const filtered = conversations.filter((conversation) => `${conversation.title} ${conversation.description ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const selectConversation = (id: string) => {
    setQuery("");
    setInboxOpen(false);
    onSelect(id);
  };
  if (!active && !inboxOnly && threadContent === undefined) return <div className={cn("grid h-full min-h-96 place-items-center rounded-sm border border-outline bg-paper", className)}><p className="typ-body-muted">No conversations yet.</p></div>;
  const inbox = (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 px-4 pt-4 pb-3">
        <Input aria-label="Search conversations" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search conversations…" startIcon={<Search />} />
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-3">
        {filtered.map((conversation) => {
          const last = conversation.messages.at(-1);
          const preview = conversationPreview?.(conversation);
          return <ChatRow key={conversation.id} href={`#chat-${conversation.id}`} title={conversation.title} avatar={conversation.avatar ?? <Avatar name={conversation.title} shape="square" />} time={preview?.time ?? last?.time} preview={preview?.text ?? last?.text ?? "Start the conversation"} state={last?.authorId === viewerId ? <CheckCheck aria-label="Sent" className="size-3.5 shrink-0" /> : undefined} unread={conversation.unread} pinned={conversation.pinned} muted={conversation.muted} active={conversation.id === active?.id} onOpen={() => selectConversation(conversation.id)} />;
        })}
        {!filtered.length ? <div className="grid flex-1 place-items-center p-6 text-center"><div><Search className="mx-auto mb-2 size-5" /><p className="typ-body-bold">No conversations found</p><p className="typ-caption mt-1">Try another name or keyword.</p></div></div> : null}
        <div ref={listEnd} />
        {inboxFooter}
      </div>
    </div>
  );
  const members = active ? (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-center gap-2 border-b border-outline pb-5 text-center">
        {active.avatar ?? <Avatar name={active.title} size="xl" shape="square" />}
        <div><h3 className="typ-heading-4">{active.title}</h3><p className="typ-body-muted mt-1">{active.description ?? `${active.members.length} members`}</p></div>
        {controls?.calls !== false ? <div className="mt-2 flex gap-2"><Button size="sm" variant="secondary" onClick={() => onCall?.("audio")}><Phone /> Call</Button><Button size="sm" variant="secondary" onClick={() => onCall?.("video")}><Video /> Video</Button></div> : null}
      </div>
      <section aria-label="Conversation members">
        <div className="mb-2 flex items-center justify-between"><h3 className="typ-caption-strong uppercase tracking-wide">Members</h3><Badge size="sm">{active.members.length}</Badge></div>
        <div className="flex flex-col gap-1">{active.members.map((member) => <div key={member.id} className="flex items-center gap-3 rounded-md px-2 py-2"><Avatar name={member.name} status={member.status} /><div className="min-w-0 flex-1"><p className="typ-body-bold truncate">{member.name}{member.id === viewerId ? " (you)" : ""}</p><p className="typ-caption truncate">{member.role ?? (member.status === "online" ? "Online" : "Member")}</p></div></div>)}</div>
      </section>
      {controls?.attachments !== false ? <section aria-label="Shared content"><h3 className="typ-caption-strong mb-2 uppercase tracking-wide">Shared</h3><button type="button" className="typ-body flex w-full items-center gap-3 rounded-md border border-outline bg-elevation-4 p-3 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep"><FileText className="size-5 shrink-0" /><span className="min-w-0 flex-1"><span className="typ-body-bold block truncate">Launch checklist.md</span><span className="typ-caption block">Shared in this conversation</span></span></button></section> : null}
    </div>
  ) : null;

  return (
    <section data-slot="chat-surface" data-split={split || undefined} aria-label={label} className={cn("flex h-full min-h-0 overflow-hidden bg-paper", variant === "card" && "min-h-[32rem] rounded-sm border border-outline", className)}>
      {!hideInbox ? <aside aria-label="Conversation list" className={cn("min-h-0 w-72 shrink-0 flex-col border-outline bg-elevation-2", inboxOnly ? "flex w-full" : split ? cn("flex w-full", active && "hidden md:flex md:w-72") : threadContent !== undefined ? cn("hidden border-r md:flex md:w-72", !active && "flex w-full md:w-72") : "hidden border-r md:flex")}><div className="flex min-h-0 flex-1 flex-col"><div className="flex min-h-11 items-center justify-between gap-3 px-4 py-2"><h2 className="typ-heading-3">{label}</h2>{inboxActions ?? <IconButton label="Start a conversation" variant="outline"><Plus /></IconButton>}</div>{inbox}</div></aside> : null}
      {threadContent !== undefined ? <div className={cn("min-h-0 min-w-0 flex-1 flex-col", active ? "flex" : "hidden md:flex")}>{threadContent}</div> : split ? <div className={cn("min-h-0 min-w-0 flex-1", !active && "hidden md:flex")}>{active ? <ChatThread conversation={active} viewerId={viewerId} onSend={onSend} onReaction={onReaction} onMessageAction={onMessageAction} onBack={() => setInboxOpen(true)} showDetailsButton={false} controls={controls} actions={actions} composerOnly /> : null}{conversation}</div> : !inboxOnly && active ? <div className="flex min-w-0 flex-1">
        <ChatThread conversation={active} viewerId={viewerId} onSend={onSend} onReaction={onReaction} onMessageAction={onMessageAction} commands={commands} onCommand={onCommand} onDismissEphemeral={onDismissEphemeral} renderWidget={renderWidget} onCall={onCall} onShowInbox={!hideInbox ? () => setInboxOpen(true) : undefined} onBack={onBack} showDetailsButton={details} composerOnly={composerOnly} onDraftChange={onDraftChange} initialDraft={initialDraft} controls={controls} footer={footer} sendActions={sendActions} actions={actions} variant="flush" />

        {details && active ? <aside aria-label="Conversation details" className="hidden w-64 shrink-0 overflow-y-auto border-l border-outline bg-elevation-2 p-4 xl:block">{members}</aside> : null}
      </div> : null}
      <Drawer open={inboxOpen} onOpenChange={setInboxOpen} title={label} side="left" className="w-[min(20rem,calc(100vw-2rem))]">{inbox}</Drawer>
    </section>
  );
}
