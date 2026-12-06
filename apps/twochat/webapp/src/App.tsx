import { useTwoDbAuth } from "@twodb/twodb-shared-frontend";
import { ChatProvider } from "./lib/chat-context";
import { Chat } from "./routes/chat/Chat";
import { useCalls } from "./routes/chat/hooks/useCalls";

/** One identity source for browser and native-auth sessions. */
export function App() {
  const { user, status } = useTwoDbAuth();
  const calls = useCalls(user?.id ?? null);
  if (status === "loading" || !user) return <div className="grid h-screen place-items-center text-sm text-muted-foreground">Loading…</div>;
  return (
    <ChatProvider
      myUserId={user.id}
      myUserName={user.name || "you"}
      onCallFrame={(frame) => {
        if (frame.type === "call_invite") calls.onIncoming(frame);
        if (frame.type === "call_accepted") void calls.onAccepted(frame.callId, frame.channelId, calls.pending?.video ?? true);
        if (frame.type === "call_ended") {
          calls.setInvite(null);
          if (calls.pending?.callId === frame.callId) void calls.end();
        }
      }}
    >
      <Chat calls={calls} />
    </ChatProvider>
  );
}
