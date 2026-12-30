import { Archive, ArchiveRestore, Boxes, Download, Ellipsis, Link, PanelRight, Pencil, SearchX, Share2, Trash2, WifiOff, Workflow } from "lucide-react";
import { useState } from "react";
import { Alert, Avatar, Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, IconButton, SceneView, Stack, Text, useLargeViewport } from "../../src";
import { open } from "../particle";
import { useToast } from "../parts/toasts";
import { boards, diagrams } from "./mock";
import { TextDrawer, withTexts } from "./Notes";
import { PartComments, partName } from "./Panels";
import { useColors, useTheme } from "./show";
import { root } from "./Shell";
import type { ScreenProps } from "./types";

/** What stands at the end of the header of a board. */
export function BoardActions({ id, state, panel, go }: ScreenProps & { id: string }) {
  const large = useLargeViewport();
  const toast = useToast();
  const board = boards.find((b) => b.id === id);
  const archived = state === "archived" || board?.archived;
  const shown = panel ? panel === "on" : large;
  if (!board || state === "missing") return null;
  return (
    <Stack direction="row" gap="xs" align="center">
      {state === "offline" ? (
        <Badge size="sm" tone="warning" icon={<WifiOff />}>
          Offline
        </Badge>
      ) : null}
      {archived ? (
        <Badge size="sm" tone="neutral">
          Archive
        </Badge>
      ) : null}
      {large ? (
        <Stack direction="row" gap="xs" align="center" role="group" aria-label="Also here">
          <Avatar size="sm" name="Ben Mehta" title="Ben Mehta" />
        </Stack>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="More about this board" size={large ? "md" : "lg"}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => toast("The link was copied.")}>
            <Link /> Copy link for members
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go({ dialog: "share" })}>
            <Share2 /> Share with a link
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go({ dialog: "export" })}>
            <Download /> Export
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go({ dialog: "rename" })}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go({ dialog: "spaces" })}>
            <Boxes /> Spaces
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => toast("This is a mock, nothing was saved.")}>
            {archived ? <ArchiveRestore /> : <Archive />} {archived ? "Take out of the archive" : "Archive"}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => go({ dialog: "delete" })}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <IconButton label="Chat, comments and changes" size={large ? "md" : "lg"} active={shown} aria-pressed={shown} onClick={() => go({ panel: shown ? "off" : "on" })}>
        <PanelRight />
      </IconButton>
    </Stack>
  );
}

/** A board: its drawings. What stands beside them is `BoardSide`. */
export function BoardPage(props: ScreenProps & { id: string }) {
  const { id, state, item, go } = props;
  const large = useLargeViewport();
  const colors = useColors(useTheme());
  const [places, setPlaces] = useState<Record<string, { x: number; y: number }>>({});
  const board = boards.find((b) => b.id === id);
  if (!board || state === "missing")
    return <EmptyState size="fill" icon={<SearchX />} title="This board does not exist" description="Maybe it was deleted, or it belongs to another workspace." action={<Button onClick={() => open(root)}>All boards</Button>} />;
  if (state === "loading")
    return (
      <Stack padding="md">
        <Text variant="muted">Loading…</Text>
      </Stack>
    );
  const empty = state === "empty";
  const [scene, part] = (item ?? "").split(":");
  return (
    <Stack grow fill>
      {state === "archived" ? (
        <Alert layout="banner" tone="neutral">
          This board is in the archive, so nothing on it changes.
        </Alert>
      ) : null}
      <Stack direction="row" grow fill>
        {empty ? (
          <EmptyState size="fill" icon={<Workflow />} title="Nothing here yet" description="Ask the agent in the chat to draw. What it draws appears here at once." action={large ? undefined : <Button size="sm" onClick={() => go({ panel: "on", tab: "chat" })}>Ask the agent</Button>} />
        ) : (
          <Stack grow fill>
            <SceneView
              label={`Diagrams of ${board.name}`}
              {...withTexts(diagrams.map((d) => ({ ...d, ...places[d.id] })), props)}
              {...colors}
              chosen={scene ? { scene, ...(part ? { part } : {}) } : undefined}
              onChoose={(c) => go({ item: c ? (c.part ? `${c.scene}:${c.part}` : c.scene) : null })}
              popup={partName(item) ? { title: partName(item)!, body: <PartComments {...props} /> } : undefined}
              onMark={(m) => go(m.part ? { item: `${m.scene}:${m.part}` } : { item: m.scene, tab: "comments", panel: "on" })}
              marks={[{ scene: "architecture", part: "cms", count: 1, label: "1 open comment on CMS" }, { scene: "sequence", count: 1, label: "1 open comment on Signing in" }]}
              onMove={(id, x, y) => setPlaces((all) => ({ ...all, [id]: { x, y } }))}
            />
          </Stack>
        )}
      </Stack>
      <TextDrawer all={diagrams} {...props} />
    </Stack>
  );
}
