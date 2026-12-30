import { Eraser, Settings2 } from "lucide-react";
import { useState } from "react";
import { Alert, IconButton, Markdown, Stack, Step, Text } from "../../src";
import { ChatThread, type ChatConversation, type ChatMessage } from "../../compound/chat-thread";
import { useToast } from "../parts/toasts";
import { me } from "./mock";
import type { ScreenProps } from "./types";

const agent = "Layers agent";
const members = [
  { id: me, name: me, status: "online" as const },
  { id: "Ben Mehta", name: "Ben Mehta", status: "online" as const },
  { id: "Mira Sen", name: "Mira Sen", status: "offline" as const },
  { id: agent, name: agent, role: "Draws on this board" },
];
const said = (id: string, authorId: string, time: string, text: string, more: Partial<ChatMessage> = {}): ChatMessage => ({ id, authorId, time, date: "Today", text, body: text, ...more });
/** A reply of the agent: what it did, then what it says. */
const reply = (id: string, time: string, text: string, steps: [kind: "edit" | "read" | "search", title: string][] = [], more: Partial<ChatMessage> = {}) =>
  said(id, agent, time, text, {
    body: (
      <Stack gap="xs">
        {steps.map(([kind, title]) => (
          <Step key={title} kind={kind} state="done" title={title} />
        ))}
        <Markdown>{text}</Markdown>
      </Stack>
    ),
    ...more,
  });

const conversation: ChatMessage[] = [
  said("1", "Ben Mehta", "10:02", "Draw how a page gets to the reader, from Cloudflare down to the content."),
  reply("2", "10:03", "I drew **How a page reaches the reader** with the reader, Cloudflare, Astro and both sources of content.", [["read", "Looked at the board"], ["edit", "Drew “How a page reaches the reader”"]], { actions: [{ id: "undo", label: "Undo" }, { id: "show", label: "Show it" }] }),
  said("3", me, "10:10", "Add the sign-in as a second diagram."),
  reply("4", "10:11", "Done. **Signing in** is to the right of the first one, with what happens when the token has run out.", [["edit", "Drew “Signing in”"], ["read", "Looked at the picture"]], { actions: [{ id: "undo", label: "Undo" }, { id: "show", label: "Show it" }] }),
];

/** The chat of a board, which all members share. */
export function Chat({ state, go }: ScreenProps) {
  const toast = useToast();
  const [sent, setSent] = useState<ChatMessage[]>([]);
  const [answer, setAnswer] = useState<string>();
  const base = state === "chat-empty" || state === "empty" || state === "no-model" ? [] : conversation;
  const extra: ChatMessage[] =
    state === "question"
      ? [
          said("q1", me, "10:20", "Add a store for the orders."),
          reply("q2", "10:20", "Which kind of store should it be?", [], { actions: ["A database", "A queue", "Decide yourself"].map((label) => ({ id: label, label, selected: answer === label, disabled: !!answer })) }),
        ]
      : state === "working"
        ? [said("w1", me, "10:21", "Put a cache between Astro and the CMS."), reply("w2", "10:21", "I will add it between them.", [["read", "Read “How a page reaches the reader”"]])]
        : state === "failed"
          ? [said("f1", me, "10:22", "Add the mobile app."), reply("f2", "10:22", "I could not finish: the account at the provider has no quota left until 14:00.")]
          : [];
  const chat: ChatConversation = {
    id: "board",
    title: agent,
    description: "Everybody on this board sees this chat",
    members,
    messages: [...base, ...extra, ...sent],
    typing: state === "working" ? "Layers agent is drawing…" : undefined,
  };
  return (
    <Stack grow fill>
      {state === "no-model" ? (
        <Alert layout="banner" tone="warning" action={{ label: "Set up", onClick: () => go({ dialog: "agent" }) }}>
          <Text variant="caption">The agent has no model yet.</Text>
        </Alert>
      ) : null}
      <ChatThread
        variant="flush"
        controls={{ calls: false, menu: false, attachments: false, reactions: false }}
        conversation={chat}
        viewerId={me}
        showDetailsButton={false}
        actions={
          <>
            {chat.messages.length ? (
              <IconButton label="Forget this conversation" onClick={() => go({ dialog: "clear" })}>
                <Eraser />
              </IconButton>
            ) : null}
            <IconButton label="Set up the agent" onClick={() => go({ dialog: "agent" })}>
              <Settings2 />
            </IconButton>
          </>
        }
        commands={[
          { name: "comments", description: "Work through the open comments", insert: "/comments " },
          { name: "review", description: "Check the diagrams and improve them", insert: "/review " },
        ]}
        onSend={({ text }) => setSent((all) => [...all, said(`s${all.length}`, me, "now", text)])}
        onMessageAction={(_, id) => (id === "undo" ? toast("This is a mock, nothing was undone.") : id === "show" ? go({ item: "architecture" }) : setAnswer(id))}
      />
    </Stack>
  );
}
