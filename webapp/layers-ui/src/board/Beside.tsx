import { IconButton, SidePanelContent, Stack, Tabs, type SceneChoice } from "@twodb/blocks";
import { X } from "lucide-react";
import type { BoardContent, ChangeInfo, CommentInfo, DiagramInfo } from "../api/layers.ts";
import { BoardChat } from "./BoardChat.tsx";
import { Changes, type Swap } from "./Changes.tsx";
import { Comments } from "./Comments.tsx";

export type Tab = "chat" | "comments" | "changes";

export interface BesideProps {
  tab: Tab;
  onTab: (tab: Tab) => void;
  /** Where it lies over the board. */
  onClose?: () => void;
  content: BoardContent;
  comments: CommentInfo[];
  changes: ChangeInfo[] | undefined;
  diagram: DiagramInfo | undefined;
  /** Chooses it and moves the view there. */
  onGo: (to: SceneChoice) => void;
  swap: Swap;
}
/** Beside the board: the chat with its agent, comments, and what agents changed. */
export function Beside(p: BesideProps) {
  const open = p.comments.filter((c) => !c.done).length;
  return (
    <>
      {/* As high as the header of the app, so that their lines meet. */}
      <Stack direction="row" gap="xs" align="end" divider="bottom" className="h-12 shrink-0 px-2">
        <Stack grow className="-mb-px">
          <Tabs
            variant="underline"
            label="Beside the board"
            value={p.tab}
            onValueChange={(t) => p.onTab(t as Tab)}
            items={[
              { value: "chat", label: "Chat" },
              { value: "comments", label: open ? `Comments ${open}` : "Comments" },
              { value: "changes", label: "Changes" },
            ]}
          />
        </Stack>
        {p.onClose ? (
          <IconButton label="Close" size="lg" className="self-center" onClick={p.onClose}>
            <X />
          </IconButton>
        ) : null}
      </Stack>
      {p.tab === "chat" ? (
        <BoardChat key={p.content.board.id} board={p.content.board} />
      ) : p.tab === "comments" ? (
        <Comments content={p.content} comments={p.comments} diagram={p.diagram} onGo={p.onGo} />
      ) : (
        <SidePanelContent>
          <Changes changes={p.changes} content={p.content} swap={p.swap} onGo={p.onGo} />
        </SidePanelContent>
      )}
    </>
  );
}
