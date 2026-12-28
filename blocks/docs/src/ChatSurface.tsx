import { useState } from "react";
import { Avatar, Badge, Button, Stack } from "@twodb/blocks/atoms";
import { Card, CardContent, CardHeader, CardTitle, CheckRow } from "@twodb/blocks/elements";
import { BellOff, Pin, Sparkles } from "lucide-react";
import { fileSize } from "@twodb/blocks/elements";
import { ChatSurface, ChatThread, type ChatAttachment, type ChatMessage, type ChatSurfaceConversation, type ChatSurfaceSend } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const members = [
  { id: "maya", name: "Maya Chen", status: "online" as const, role: "Product design" },
  { id: "jordan", name: "Jordan Lee", status: "online" as const, role: "Engineering" },
  { id: "alex", name: "Alex Morgan", status: "away" as const, role: "Product" },
  { id: "you", name: "Sam Rivera", status: "online" as const, role: "Design systems" },
];

const initialConversations: ChatSurfaceConversation[] = [
  {
    id: "studio",
    title: "The studio",
    description: "Design, engineering, and the next release.",
    avatar: <Avatar name="The studio" shape="square" />,
    members,
    unread: 2,
    pinned: true,
    typing: "Maya is typing…",
    messages: [
      { id: "welcome", authorId: "maya", date: "Yesterday", time: "16:42", text: "The new direction is ready for a first look.", body: "The new direction is ready for a first look." },
      { id: "details", authorId: "maya", date: "Yesterday", time: "16:43", text: "Would love your eyes on the little details before we share it.", body: "Would love your eyes on the little details before we share it." },
      { id: "calmer", authorId: "jordan", date: "Today", time: "09:44", text: "Much calmer. The spacing makes all the difference ✨", body: "Much calmer. The spacing makes all the difference ✨", reactions: [{ emoji: "❤️", count: 2, names: "Maya and Alex" }] },
      { id: "space", authorId: "you", date: "Today", time: "09:46", text: "Agreed. Everything has a little more room to breathe.", body: "Agreed. Everything has a little more room to breathe.", delivery: "read" },
      { id: "review", authorId: "alex", date: "Today", time: "09:48", text: "Quick walkthrough at 2? I would love your take on the final flow.", body: <>Quick walkthrough at 2? <span className="typ-info">@Sam Rivera</span> would love your take on the final flow.</> },
      { id: "yes", authorId: "you", date: "Today", time: "09:49", text: "Sounds good — see you then.", body: "Sounds good — see you then.", delivery: "read", replyTo: "review", reactions: [{ emoji: "👍", count: 1, names: "Jordan" }] },
      { id: "image", authorId: "maya", date: "Today", time: "09:50", text: "Here is the final visual direction.", body: "Here is the final visual direction.", attachment: { name: "Design review.svg", kind: "image", type: "image/svg+xml", src: "/chat/design-review.svg", width: 960, height: 600, detail: "960 × 600" } },
      { id: "video", authorId: "jordan", date: "Today", time: "09:51", text: "A quick walkthrough of the responsive flow.", body: "A quick walkthrough of the responsive flow.", attachment: { name: "Walkthrough.mp4", kind: "video", type: "video/mp4", src: "/chat/walkthrough.mp4", poster: "/chat/walkthrough-poster.svg", width: 960, height: 540, duration: 3000 } },
      { id: "audio", authorId: "alex", date: "Today", time: "09:52", text: "A voice note for the review.", body: "A voice note for the review.", attachment: { name: "Review notes.wav", kind: "audio", type: "audio/wav", src: "/chat/review-notes.wav", duration: 2000, loudness: [0.2,0.4,0.65,0.3,0.75,0.85,0.45,0.7,0.3,0.6,0.9,0.55,0.35,0.7,0.5,0.8,0.4,0.65,0.25,0.6,0.85,0.45,0.3,0.75,0.55,0.8,0.4,0.6,0.3,0.7,0.5,0.9] } },
      { id: "coffee", authorId: "maya", date: "Today", time: "09:53", text: "The launch checklist is attached.", body: "The launch checklist is attached.", attachment: { name: "Launch checklist.md", type: "text/markdown", src: "/chat/launch-checklist.md", detail: "Markdown · 12 KB", size: 12000 } },
      { id: "launch-plan", authorId: "jordan", date: "Today", time: "09:54", text: "I wrote down the full walkthrough so everyone can review it before we meet. First, we’ll look at the event page as a guest and make sure the date, location, and group details are easy to find. Then we’ll open the chat and check that the conversation feels useful without taking over the page.\n\nAfter that, let’s try catching up on older messages, replying to a specific note, mentioning someone, and finding a pinned update. Finally, we should check the narrow layout together and make sure long notes remain easy to skim.", body: "I wrote down the full walkthrough so everyone can review it before we meet. First, we’ll look at the event page as a guest and make sure the date, location, and group details are easy to find. Then we’ll open the chat and check that the conversation feels useful without taking over the page.\n\nAfter that, let’s try catching up on older messages, replying to a specific note, mentioning someone, and finding a pinned update. Finally, we should check the narrow layout together and make sure long notes remain easy to skim." },
      { id: "thinking", authorId: "maya", date: "Today", time: "09:55", text: "I’d recommend the calmer direction for the first release.", body: "I’d recommend the calmer direction for the first release.", disclosure: { showLabel: "Show design rationale", hideLabel: "Hide design rationale", children: "The group asked for a conversation that feels useful without taking over the workspace. The softer fills, external names, and quieter metadata keep attention on the messages. The responsive drawers preserve the same flow on a smaller screen." } },
      { id: "choice", authorId: "alex", date: "Today", time: "09:56", text: "Which direction should we use for the walkthrough?", body: "Which direction should we use for the walkthrough?", actions: [{ id: "calm", label: "Calmer layout", selected: true }, { id: "compact", label: "Compact layout" }, { id: "later", label: "Decide later" }] },
      { id: "readiness", authorId: "maya", date: "Today", time: "09:57", text: "", body: null, widget: { surface: "a2ui", component: "LaunchReadiness", props: { title: "Launch readiness", complete: 3, total: 4, remaining: "Confirm mobile walkthrough" } } },
      { id: "private-note", authorId: "you", date: "Today", time: "09:58", text: "Your draft is saved locally.", body: "Your draft is saved locally.", ephemeral: { label: <><span className="typ-caption-strong">Only you</span><span aria-hidden className="typ-caption px-1.5 opacity-40">·</span>Your draft is saved locally.</> } },
    ],
  },
  {
    id: "blocks",
    title: "Blocks design system",
    description: "One shared language for every product surface.",
    members: [members[0]!, members[1]!, members[3]!],
    messages: [
      { id: "tokens", authorId: "jordan", date: "Today", time: "08:24", text: "All of the new semantic tokens are in place.", body: "All of the new semantic tokens are in place. The gallery now uses the same typography roles as the apps." },
      { id: "review", authorId: "maya", date: "Today", time: "08:31", text: "I’ll review the compound layouts next.", body: "I’ll review the compound layouts next. The smaller controls feel much more consistent." },
      { id: "thanks", authorId: "you", date: "Today", time: "08:35", text: "Thanks! I’ll bring the chat mock into the gallery too.", body: "Thanks! I’ll bring the chat mock into the gallery too.", delivery: "arrived" },
    ],
  },
  {
    id: "maya",
    title: "Maya Chen",
    description: "A direct conversation with Maya.",
    avatar: <Avatar name="Maya Chen" />,
    members: [members[0]!, members[3]!],
    messages: [
      { id: "hello", authorId: "maya", date: "Yesterday", time: "14:02", text: "Do you have a minute to look at the launch page?", body: "Do you have a minute to look at the launch page?" },
      { id: "sure", authorId: "you", date: "Yesterday", time: "14:05", text: "Of course — send it over.", body: "Of course — send it over.", delivery: "read" },
      { id: "link", authorId: "maya", date: "Yesterday", time: "14:06", text: "Here are the latest notes.", body: "Here are the latest notes.", attachment: { name: "Launch page notes.pdf", detail: "2.4 MB · PDF" } },
    ],
  },
];

function attachmentFromFile(file: File): ChatAttachment {
  const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "file";
  return { name: file.name, type: file.type, kind, size: file.size, detail: fileSize(file.size), src: URL.createObjectURL(file) };
}

function messageFromSend(text: string, attachments: File[], replyTo?: string, index = 0): ChatMessage {
  const file = attachments[index];
  return {
    id: `local-${Date.now()}-${index}`,
    authorId: "you",
    date: "Today",
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    text: text || file?.name || "Attachment",
    body: text || file?.name || "Attachment",
    delivery: "sent",
    replyTo: index === 0 ? replyTo : undefined,
    attachment: file ? attachmentFromFile(file) : undefined,
  };
}

interface ReadinessWidget {
  surface: "a2ui";
  component: "LaunchReadiness";
  props: { title: string; complete: number; total: number; remaining: string };
}

function ChatWidget({ widget }: { widget: unknown }) {
  const [confirmed, setConfirmed] = useState(false);
  if (typeof widget !== "object" || widget === null || !('surface' in widget) || widget.surface !== "a2ui") return <p className="typ-caption">Unsupported widget</p>;
  const { props } = widget as ReadinessWidget;
  return <Card className="w-full max-w-lg"><CardHeader><Stack direction="row" align="center" justify="between" gap="md"><CardTitle>{props.title}</CardTitle><Badge tone="success">{confirmed ? props.total : props.complete}/{props.total} ready</Badge></Stack></CardHeader><CardContent><Stack gap="sm">{["Visual direction", "Responsive layouts", "Keyboard and accessibility"].map((label) => <CheckRow key={label} label={label} done onDone={() => undefined}>{label}</CheckRow>)}<CheckRow label={props.remaining} done={confirmed} onDone={setConfirmed}>{props.remaining}</CheckRow>{confirmed ? <Button size="sm" className="self-start">Create launch plan</Button> : null}</Stack></CardContent></Card>;
}

const commands = [
  { name: "pin", description: "Pin this conversation", icon: <Pin /> },
  { name: "mute", description: "Mute notifications", icon: <BellOff /> },
  { name: "summarize", description: "Summarize the conversation", icon: <Sparkles />, insert: "Summarize this conversation" },
];

function useChatConversations() {
  const [conversations, setConversations] = useState(initialConversations);
  const [activeId, setActiveId] = useState("studio");
  const select = (id: string) => {
    setActiveId(id);
    setConversations((current) => current.map((conversation) => conversation.id === id ? { ...conversation, unread: 0 } : conversation));
  };
  const send = ({ conversationId, text, attachments, replyTo }: ChatSurfaceSend) => {
    setConversations((current) => current.map((conversation) => conversation.id !== conversationId ? conversation : {
      ...conversation,
      typing: undefined,
      messages: [...conversation.messages, ...(attachments.length ? attachments.map((_, index) => messageFromSend(text, attachments, replyTo, index)) : [messageFromSend(text, attachments, replyTo)])],
    }));
  };
  const react = (messageId: string, emoji: string) => setConversations((current) => current.map((conversation) => conversation.id !== activeId ? conversation : {
    ...conversation,
    messages: conversation.messages.map((message) => {
      if (message.id !== messageId) return message;
      const existing = message.reactions?.find((reaction) => reaction.emoji === emoji);
      const reactions = existing
        ? existing.mine
          ? message.reactions?.filter((reaction) => reaction !== existing)
          : message.reactions?.map((reaction) => reaction === existing ? { ...reaction, count: reaction.count + 1, mine: true, names: "You and others" } : reaction)
        : [...(message.reactions ?? []), { emoji, count: 1, mine: true, names: "You" }];
      return { ...message, reactions };
    }),
  }));
  const choose = (messageId: string, actionId: string) => setConversations((current) => current.map((conversation) => ({ ...conversation, messages: conversation.messages.map((message) => message.id === messageId ? { ...message, actions: message.actions?.map((action) => ({ ...action, selected: action.id === actionId })) } : message) })));
  const [commandRun, setCommandRun] = useState<string>();
  const dismissEphemeral = (messageId: string) => setConversations((current) => current.map((conversation) => ({ ...conversation, messages: conversation.messages.filter((message) => message.id !== messageId) })));
  return { conversations, activeId, select, send, react, choose, dismissEphemeral, commandRun, runCommand: (command: { name: string }) => setCommandRun(command.name) };
}

export function ChatSurfaceExample() {
  const { conversations, activeId, select, send, react, choose, dismissEphemeral, runCommand } = useChatConversations();
  return <AtomShowcase category="compound" title="Chat surface" description="A complete responsive conversation workspace composed entirely from Blocks.">
    <AtomSection id="chat-surface-workspace" title="Workspace" description="Choose a conversation, reply to a message, add a reaction, attach files, or send a message. On small screens, conversations and details open in drawers.">
      <div className="h-[min(46rem,75dvh)] min-h-[34rem] bg-elevation-3 p-2 sm:p-4"><ChatSurface conversations={conversations} activeId={activeId} viewerId="you" onSelect={select} onSend={send} onReaction={react} onMessageAction={choose} renderWidget={(widget) => <ChatWidget widget={widget} />} commands={commands} onCommand={runCommand} onDismissEphemeral={dismissEphemeral} /></div>
    </AtomSection>
    <AtomUsage label="ChatSurface" code={`<ChatSurface\n  conversations={conversations}\n  activeId={activeId}\n  viewerId="you"\n  onSelect={setActiveId}\n  onSend={({ conversationId, text, attachments, replyTo }) => {\n    // Persist the message and update the conversation.\n  }}\n  onReaction={(messageId, emoji) => toggleReaction(messageId, emoji)}\n/>`} />
  </AtomShowcase>;
}



export function ChatThreadExample() {
  const { conversations, send, react, choose, dismissEphemeral, commandRun, runCommand } = useChatConversations();
  const conversation = conversations[0]!;
  return <AtomShowcase category="compound" title="Chat thread" description="A single complete conversation, ready to embed in any app layout.">
    <AtomSection id="chat-thread-conversation" title="Conversation" description="The header, grouped messages, replies, reactions, attachments, composer, and member details are all included.">
      <div className="h-[min(46rem,75dvh)] min-h-[34rem] bg-elevation-3 p-2 sm:p-4"><ChatThread conversation={conversation} viewerId="you" footer={commandRun ? <span>Last command: <span className="typ-info">/{commandRun}</span></span> : undefined} onSend={send} onReaction={react} onMessageAction={choose} renderWidget={(widget) => <ChatWidget widget={widget} />} commands={commands} onCommand={runCommand} onDismissEphemeral={dismissEphemeral} /></div>
    </AtomSection>
    <AtomUsage label="ChatThread" code={`<ChatThread
  conversation={conversation}
  viewerId="you"
  onSend={({ conversationId, text, attachments, replyTo }) => {
    // Persist the message and update the conversation.
  }}
  onReaction={(messageId, emoji) => toggleReaction(messageId, emoji)}
  renderWidget={(widget) => <PluginA2UISurface surface={widget} />}
  commands={[
    { name: "pin", description: "Pin this conversation" },
    { name: "summarize", description: "Summarize the conversation", insert: "Summarize this conversation" },
  ]}
  onCommand={(command) => runCommand(command)}
  onDismissEphemeral={(messageId) => dismissNotice(messageId)}
/>`} />
  </AtomShowcase>;
}
