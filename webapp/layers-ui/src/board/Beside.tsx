import { Avatar, Badge, Button, EmptyState, Feed, FeedItem, SidebarTabs, SidePanelContent, SidePanelHeader, Stack, Text, type SceneChoice } from "@twodb/blocks";
import { Bot, History, Redo2, Undo2 } from "lucide-react";
import type { BoardContent, ChangeInfo, CommentInfo, DiagramInfo, PartInfo } from "../api/layers.ts";
import { groups, said } from "../lib/changes.ts";
import { useLayers } from "../parts/context.tsx";
import { BoardChat } from "./BoardChat.tsx";
import { Comments } from "./Comments.tsx";
import { Texts } from "./Texts.tsx";

export type Tab = "chat" | "text" | "comments" | "changes";

export interface BesideProps {
  tab: Tab;
  onTab: (tab: Tab) => void;
  content: BoardContent;
  comments: CommentInfo[];
  changes: ChangeInfo[] | undefined;
  diagram: DiagramInfo | undefined;
  part: PartInfo | undefined;
  /** Chooses it and moves the view there. */
  onGo: (to: SceneChoice) => void;
  onChoose: (what: SceneChoice | undefined) => void;
  swap: { busy: boolean; run: (what: { id: ChangeInfo["id"]; redo?: boolean }) => void };
}
/** Beside the board: the chat with its agent, the text of a diagram, comments, and what agents changed. */
export function Beside(p: BesideProps) {
  const { nameOf, shows } = useLayers();
  const open = p.comments.filter((c) => !c.done).length;
  return (
    <>
      <SidePanelHeader>
        <SidebarTabs
          label="Beside the board"
          value={p.tab}
          onChange={(t) => p.onTab(t as Tab)}
          tabs={[
            { value: "chat", label: "Chat" },
            { value: "text", label: "Text" },
            { value: "comments", label: "Comments", badge: open || undefined },
            { value: "changes", label: "Changes" },
          ]}
        />
      </SidePanelHeader>
      {p.tab === "chat" ? (
        <BoardChat key={p.content.board.id} board={p.content.board} />
      ) : (
        <SidePanelContent>{p.tab === "text" ? <Texts diagrams={p.content.diagrams} diagram={p.diagram} onGo={p.onGo} onChoose={p.onChoose} by={(d) => `${d.agent || nameOf(d.edited_by)}, ${shows.short(d.edited_at)}`} /> : p.tab === "comments" ? <Comments {...p} /> : <Changes {...p} />}</SidePanelContent>
      )}
    </>
  );
}

function Changes({ changes, content, swap }: BesideProps) {
  const { nameOf, shows } = useLayers();
  if (!changes) return <Text variant="muted">Loading…</Text>;
  if (!changes.length) return <EmptyState icon={<History />} title="No changes yet" description="What agents change is listed here for 30 days, and can be undone." />;
  return (
    <Feed label="Changes of the last 30 days">
      {groups(changes).map((g) => (
        <FeedItem
          key={g.id}
          media={g.agent ? <Bot /> : <Avatar size="xs" name={nameOf(g.by)} />}
          title={g.agent ? `${g.agent} for ${nameOf(g.by)}` : nameOf(g.by)}
          time={shows.short(g.at)}
          actions={
            g.can && !content.board.archived ? (
              <Button variant="ghost" size="sm" disabled={swap.busy} onClick={() => swap.run({ id: g.changes[0]!.id, redo: g.can === "redo" })}>
                {g.can === "undo" ? <Undo2 /> : <Redo2 />} {g.can === "undo" ? "Undo" : "Bring back"}
              </Button>
            ) : undefined
          }
        >
          <Stack gap="xs" align="start">
            {g.label ? <Text wrap="anywhere">{g.label}</Text> : null}
            {g.changes.map((c) => (
              <Text key={c.id} variant="caption" wrap="anywhere">
                {said(c)}
              </Text>
            ))}
            {g.undone ? (
              <Badge size="sm" tone="neutral">
                Undone
              </Badge>
            ) : null}
          </Stack>
        </FeedItem>
      ))}
    </Feed>
  );
}
