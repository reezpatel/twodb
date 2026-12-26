import { Avatar, Badge, Button, EmptyState, Feed, FeedItem, Markdown, OpenRow, OpenRows, SidebarTabs, SidePanelContent, SidePanelHeader, Stack, Text, type SceneChoice } from "@twodb/blocks";
import { Bot, FileText, History, Redo2, Undo2, Workflow } from "lucide-react";
import type { BoardContent, ChangeInfo, CommentInfo, DiagramInfo, PartInfo } from "../api/layers.ts";
import { groups, said } from "../lib/changes.ts";
import { useLayers } from "../parts/context.tsx";
import { Comments } from "./Comments.tsx";

export type Tab = "text" | "comments" | "changes";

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
/** Beside the board: the text of a diagram, comments, and what agents changed. */
export function Beside(p: BesideProps) {
  const open = p.comments.filter((c) => !c.done).length;
  return (
    <>
      <SidePanelHeader>
        <SidebarTabs
          label="Beside the board"
          value={p.tab}
          onChange={(t) => p.onTab(t as Tab)}
          tabs={[
            { value: "text", label: "Text" },
            { value: "comments", label: "Comments", badge: open || undefined },
            { value: "changes", label: "Changes" },
          ]}
        />
      </SidePanelHeader>
      <SidePanelContent>{p.tab === "text" ? <Texts {...p} /> : p.tab === "comments" ? <Comments {...p} /> : <Changes {...p} />}</SidePanelContent>
    </>
  );
}

function Texts({ content: { diagrams }, diagram, onGo, onChoose }: BesideProps) {
  const { nameOf, shows } = useLayers();
  if (!diagrams.length) return <EmptyState icon={<FileText />} title="No diagrams yet" />;
  if (!diagram)
    return (
      <Stack gap="sm">
        <Text variant="muted">Choose a diagram to read about it.</Text>
        <OpenRows label="Diagrams">
          {diagrams.map((d) => (
            <OpenRow key={d.id} media={<Workflow />} title={d.title || d.key} description={d.kind + (d.form && `, ${d.form}`)} onOpen={() => onGo({ scene: d.id })} />
          ))}
        </OpenRows>
      </Stack>
    );
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Text as="h2" variant="heading">
          {diagram.title || diagram.key}
        </Text>
        <Text variant="caption">
          {diagram.agent || nameOf(diagram.edited_by)}, {shows.short(diagram.edited_at)}
        </Text>
      </Stack>
      {diagram.text.trim() ? <Markdown level={3}>{diagram.text}</Markdown> : <Text variant="muted">There is no text beside this diagram. An agent can write one.</Text>}
      <Stack direction="row" gap="sm">
        <Button variant="secondary" size="sm" onClick={() => onGo({ scene: diagram.id })}>
          Show it
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onChoose(undefined)}>
          All diagrams
        </Button>
      </Stack>
    </Stack>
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
