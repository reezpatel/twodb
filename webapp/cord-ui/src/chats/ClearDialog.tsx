import { AskDialog } from "@twodb/app-kit";
import { useCord } from "../parts/context.tsx";
import type { ChatId } from "../lib/store.ts";

export function ClearDialog({ chat, onClose }: { chat: ChatId; onClose: () => void }) {
  const { store } = useCord();
  return (
    <AskDialog title="Clear this chat?" submit="Clear for me" areas={[]} run={() => store.clear(chat)} onClose={onClose}>
      All messages that are there now disappear for you, on all your devices. The others still have them.
    </AskDialog>
  );
}
