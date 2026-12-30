import { Bot, Ellipsis, History, Link, MessageSquare, Redo2, Trash2, Undo2 } from "lucide-react";
import { ActivityList, Avatar, Button, CommentComposer, CommentList, CommentThread, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, IconButton, SidePanelContent, Stack, Text } from "../../src";
import { useToast } from "../parts/toasts";
import { changes, comments, diagrams, me } from "./mock";
import type { Comment, ScreenProps } from "./types";

const chosenOf = (item: string | null) => {
  const [id, part] = (item ?? "").split(":");
  const diagram = diagrams.find((d) => d.id === id);
  return { diagram, part: diagram?.parts.find((p) => p.key === part) };
};

const nameOf = (about?: { diagram: string; part?: string }) => {
  const d = diagrams.find((x) => x.id === about?.diagram);
  if (!d) return "The whole board";
  const part = d.parts.find((p) => p.key === about?.part);
  return part ? `${d.title} › ${part.name}` : d.title;
};

function Thread({ comment: c, about, archived }: { comment: Comment; about?: { label: string; onOpen: () => void }; archived: boolean }) {
  const toast = useToast();
  const mock = () => toast("This is a mock, nothing was saved.");
  return (
    <CommentThread
      me={me}
      comment={{ id: c.id, name: c.by, time: c.when, text: c.text }}
      replies={c.answers?.map((a, i) => ({ id: `${c.id}-${i}`, name: a.by, time: a.when, text: a.text, agent: a.agent }))}
      about={about}
      resolved={c.done}
      onResolve={archived ? undefined : mock}
      onReply={archived ? undefined : mock}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="More about this comment">
              <Ellipsis />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => toast("The link was copied.")}>
              <Link /> Copy link
            </DropdownMenuItem>
            {archived ? null : (
              <DropdownMenuItem variant="destructive" onSelect={mock}>
                <Trash2 /> Delete
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    />
  );
}

/** What was said about one part, and the box to say more, for the window beside it. */
export function PartComments({ state, item }: Pick<ScreenProps, "state" | "item">) {
  const toast = useToast();
  const [id, part] = (item ?? "").split(":");
  const all = state === "empty" || state === "no-comments" ? [] : comments;
  const here = all.filter((c) => c.about?.diagram === id && c.about?.part === part);
  const archived = state === "archived";
  return (
    <Stack gap="sm">
      {here.length ? (
        <CommentList label="Comments">
          {here.map((c) => (
            <Thread key={c.id} comment={c} archived={archived} />
          ))}
        </CommentList>
      ) : null}
      {archived ? (
        here.length ? null : <Text variant="muted">No comments.</Text>
      ) : (
        <CommentComposer key={item} placeholder="What should change?" onSubmit={() => toast("This is a mock, nothing was saved.")} />
      )}
    </Stack>
  );
}

export const partName = (item: string | null) => chosenOf(item).part?.name;

/** The threads of a board, and below them the box for a new one. */
export function CommentsPanel({ state, item, go }: ScreenProps) {
  const toast = useToast();
  const all = state === "empty" || state === "no-comments" ? [] : comments;
  const { diagram, part } = chosenOf(item);
  const mock = () => toast("This is a mock, nothing was saved.");
  const archived = state === "archived";
  return (
    <>
      <SidePanelContent>
        {all.length ? (
          <CommentList label="Comments">
            {all.map((c) => (
              <Thread key={c.id} comment={c} archived={archived} about={c.about ? { label: nameOf(c.about), onOpen: () => go({ item: c.about!.part ? `${c.about!.diagram}:${c.about!.part}` : c.about!.diagram }) } : undefined} />
            ))}
          </CommentList>
        ) : (
          <EmptyState size="sm" icon={<MessageSquare />} title="No comments yet" description="Click a part of a drawing and write what should change. The agent reads it." />
        )}
      </SidePanelContent>
      {archived ? null : (
        <Stack padding="md">
          <CommentComposer
            placeholder={diagram && !part ? `Comment on ${diagram.title}…` : "Comment on the whole board…"}
            onSubmit={mock}
          />
        </Stack>
      )}
    </>
  );
}

export function ChangesPanel({ state, go }: ScreenProps) {
  const toast = useToast();
  if (state === "empty" || state === "no-changes") return <EmptyState icon={<History />} title="No changes yet" description="What agents change is listed here for 30 days, and can be undone." />;
  return (
    <ActivityList
      label="Changes of the last 30 days"
      groups={(["Today", "Yesterday", "Earlier"] as const).map((day) => ({
        label: day,
        entries: changes
          .filter((c) => c.day === day)
          .map((c) => ({
            id: c.id,
            media: c.agent ? <Bot className="size-4" /> : <Avatar size="xs" name={c.by} />,
            who: c.agent ?? c.by,
            did: c.did,
            forWhom: c.agent ? `for ${c.by}` : undefined,
            time: c.when,
            undone: c.undone,
            details: c.what.map((w) => ({ id: w.diagram, title: w.title, kind: w.kind, note: w.note, onOpen: diagrams.some((d) => d.id === w.diagram) ? () => go({ item: w.diagram }) : undefined })),
            action:
              state === "archived" ? undefined : (
                <Button variant="outline" size="sm" onClick={() => toast("This is a mock, nothing was changed.")}>
                  {c.undone ? <Redo2 /> : <Undo2 />} {c.undone ? "Bring back" : "Undo"}
                </Button>
              ),
          })),
      })).filter((g) => g.entries.length)}
    />
  );
}
