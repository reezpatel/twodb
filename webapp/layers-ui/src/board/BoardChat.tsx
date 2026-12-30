import { Chat, type ChatHost, type ChatInfo } from "@twodb/agent-chat";
import { AskDialog, Loaded } from "@twodb/app-kit";
import { EmptyState, IconButton, Spacer, Stack, Text } from "@twodb/blocks";
import { Bot, Eraser, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { BoardInfo } from "../api/layers.ts";
import type { Host } from "../host.ts";
import { useHost, useRead } from "../parts/data.ts";
import { AgentDialog } from "./AgentDialog.tsx";

/** The saved prompts of the server, see `agent.rs` there. */
const COMMANDS = [
  { name: "comments", description: "Work through the open comments", hint: null, prompt: true },
  { name: "review", description: "Check the diagrams and improve them", hint: null, prompt: true },
];

/** The chat of a board, as the chat window of `agent-chat` needs it. */
function chatHost(host: Host, board: BoardInfo["id"]): ChatHost {
  return {
    machine: false,
    openPage: (address) => host.openPage(address),
    open: (after, most, tell, stop) => host.stream("layers.chat.open", { board, after, most: most ?? null }, tell as Parameters<typeof host.stream<"layers.chat.open">>[2], stop),
    prompt: (message, parts) => host.call("layers.chat.prompt", { board, message, parts }),
    answer: (question, answers) => host.call("layers.chat.answer", { board, question, answers }),
    stop: () => host.call("layers.chat.stop", { board }),
    sendNow: () => host.call("layers.chat.send_now", { board }),
    changeQueue: (message, parts) => host.call("layers.chat.change_queue", { board, message, parts }),
    // Everybody reads the same chat, so there is nothing to mark as seen.
    seen: async () => {},
    commands: async () => COMMANDS,
    wake: async () => {},
    setOption: async () => {},
  };
}

/** The agent of the board. All members see the same conversation. */
export function BoardChat({ board }: { board: BoardInfo }) {
  const host = useHost();
  const read = useRead("chat", "layers.chat.get", { board: board.id });
  const chat = useMemo(() => chatHost(host, board.id), [host, board.id]);
  const [dialog, setDialog] = useState<"settings" | "clear">();
  return (
    <>
      <Stack direction="row" gap="xs" align="center" padding="sm">
        <Text variant="hint">Everybody on this board sees this chat.</Text>
        <Spacer />
        {read.data?.last ? (
          <IconButton label="Forget this conversation" onClick={() => setDialog("clear")}>
            <Eraser />
          </IconButton>
        ) : null}
        <IconButton label="Set up the agent" onClick={() => setDialog("settings")}>
          <Settings2 />
        </IconButton>
      </Stack>
      <Loaded of={read}>
        {(info) => (
          // After the conversation was forgotten, it is another one.
          <Chat
            key={`${info.id} ${info.created}`}
            chat={{ ...info, until: null, options: [] } as ChatInfo}
            host={chat}
            empty={<EmptyState icon={<Bot />} title="Ask the agent" description="It draws and changes what is on this board, and works through comments." />}
          />
        )}
      </Loaded>
      {dialog === "settings" ? <AgentDialog board={board} onClose={() => setDialog(undefined)} /> : null}
      {dialog === "clear" ? (
        <AskDialog title="Forget this conversation?" submit="Forget" areas={["chat"]} run={() => host.call("layers.chat.clear", { board: board.id })} done="The conversation was forgotten." onClose={() => setDialog(undefined)}>
          It is removed for everybody. The diagrams and comments stay.
        </AskDialog>
      ) : null}
    </>
  );
}
