import { X } from "lucide-react";
import { Drawer, IconButton, SidePanelContent, Stack, Tabs, useLargeViewport } from "../../src";
import { Chat } from "./Chat";
import { boards, comments } from "./mock";
import { ChangesPanel, CommentsPanel } from "./Panels";
import type { ScreenProps, Tab } from "./types";

/** Beside a board: the chat with its agent, comments and changes. On a phone it is over the board. */
export function BoardSide(props: ScreenProps & { id: string }) {
  const { id, state, tab, panel, go } = props;
  const large = useLargeViewport();
  if (!boards.some((b) => b.id === id) || state === "missing" || state === "loading") return null;
  const current = (tab as Tab | null) ?? "chat";
  const waiting = comments.filter((c) => !c.done).length;
  const none = state === "empty" || state === "no-comments";
  return (
    <Drawer
      variant="flush"
      mode={large ? "push" : "overlay"}
      mobileSheet={false}
      resizable
      size={400}
      resizeLabel="Width of the panel"
      title="Chat, comments and changes"
      open={panel ? panel === "on" : large}
      onOpenChange={(on) => go({ panel: on ? "on" : "off" })}
    >
      {/* As high as the header of the app, so that their lines meet. */}
      <Stack direction="row" gap="xs" align="end" divider="bottom" className="h-12 shrink-0 px-2">
        <Stack grow className="-mb-px">
          <Tabs
            variant="underline"
            label="Beside the board"
            value={current}
            onValueChange={(t) => go({ tab: t })}
            items={[
              { value: "chat", label: "Chat" },
                { value: "comments", label: none || !waiting ? "Comments" : `Comments ${waiting}` },
              { value: "changes", label: "Changes" },
            ]}
          />
        </Stack>
        {large ? null : (
          <IconButton label="Close" size="lg" className="self-center" onClick={() => go({ panel: "off" })}>
            <X />
          </IconButton>
        )}
      </Stack>
      {current === "chat" ? (
        <Chat {...props} />
      ) : current === "comments" ? (
        <CommentsPanel {...props} />
      ) : (
        <SidePanelContent>
          <ChangesPanel {...props} />
        </SidePanelContent>
      )}
    </Drawer>
  );
}
