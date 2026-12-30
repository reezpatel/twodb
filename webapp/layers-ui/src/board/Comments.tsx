import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, CommentComposer, CommentList, CommentThread, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, IconButton, Markdown, SidePanelContent, Stack, Text, type SceneChoice } from "@twodb/blocks";
import { Ellipsis, Link, MessageSquare, Trash2 } from "lucide-react";
import { useRef } from "react";
import type { BoardContent, CommentInfo, DiagramInfo, PartInfo } from "../api/layers.ts";
import { draftOf, keepDraft } from "../lib/unsaved.ts";
import { useLayers } from "../parts/context.tsx";
import { useAction, useHost, useQuickAction } from "../parts/data.ts";
import { CopyForAgent } from "./CopyForAgent.tsx";

/** A new comment, with what was begun kept until the server has it. */
function Write({ board, where, about, placeholder }: { board: BoardContent["board"]["id"]; where: string; about: { key: string | null; part: string | null }; placeholder: string }) {
  const host = useHost();
  // The same again after a lost reply, so it is not there twice.
  const id = useRef(newId<"Comment">());
  const add = useAction((text: string) => host.call("layers.comment.add", { board, id: id.current, text, ...about }), ["comments", "board"]);
  return (
    <Stack gap="sm">
      {add.error ? (
        <Alert tone="danger" icon>
          {messageOf(add.error)}
        </Alert>
      ) : null}
      <CommentComposer key={where} placeholder={placeholder} draft={draftOf(where)} onDraft={(text) => keepDraft(where, text)} onSubmit={(text) => add.mutateAsync(text).then(() => void (id.current = newId<"Comment">()))} />
    </Stack>
  );
}

function Thread({ comment: c, content, onGo }: { comment: CommentInfo; content: BoardContent; /** Left out, where it belongs is not said. */ onGo?: (to: SceneChoice) => void }) {
  const host = useHost();
  const { me, nameOf, shows } = useLayers();
  const { toast } = useToasts();
  const finish = useQuickAction((done: boolean) => host.call("layers.comment.finish", { id: c.id, done }), ["comments", "board"]);
  const remove = useQuickAction(() => host.call("layers.comment.delete", { id: c.id }), ["comments", "board"], "The comment was deleted.");
  const answered = useRef(newId<"Comment">());
  const answer = useAction((text: string) => host.call("layers.comment.add", { board: content.board.id, id: answered.current, text, answer_to: c.id }), ["comments", "board"]);
  const diagram = content.diagrams.find((d) => d.key === c.key);
  const there = diagram?.parts.some((p) => p.key === c.part);
  const gone = (c.part !== null && !there) || (c.key !== null && !diagram);
  const target = c.key === null ? "The whole board" : `${diagram ? diagram.title || diagram.key : c.key}${c.part === null ? "" : ` \u203a ${c.part_name}`}`;
  const free = !content.board.archived;
  const who = (by: string, agent: string) => (agent ? `${agent} for ${nameOf(by)}` : nameOf(by));
  const message = (m: { id: string; by: string; agent: string; at: number; text: string }) => ({ id: m.id, name: who(m.by, m.agent), agent: !!m.agent, time: shows.short(m.at), text: m.text, body: <Markdown dialect="chat">{m.text}</Markdown> });
  return (
    <Stack gap="xs">
      <CommentThread
        comment={message(c)}
        replies={c.answers.map(message)}
        about={onGo ? { label: gone ? `${target} (not there any more)` : target, onOpen: diagram ? () => onGo({ scene: diagram.id, ...(there && c.part !== null ? { part: c.part } : {}) }) : undefined } : undefined}
        resolved={c.done}
        onResolve={free ? () => void finish.start(!c.done).then(() => c.done || toast("Resolved.", { action: { label: "Undo", run: () => finish.run(false) } }), () => {}) : undefined}
        onReply={free ? (text) => answer.mutateAsync(text).then(() => void (answered.current = newId<"Comment">())) : undefined}
        replyDraft={draftOf(c.id)}
        onReplyDraft={(text) => keepDraft(c.id, text)}
        me={nameOf(me.user)}
        actions={
          free && c.by === me.user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="More about this comment">
                  <Ellipsis />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(host.addressOf(`b/${content.board.id}`)).then(() => toast("The link of the board was copied."), () => toast("The browser does not allow copying.", { tone: "error" }))}>
                  <Link /> Copy link of the board
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => remove.run(undefined)}>
                  <Trash2 /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null
        }
      />
      {answer.error ? (
        <Alert tone="danger" icon>
          {messageOf(answer.error)}
        </Alert>
      ) : null}
    </Stack>
  );
}

/** The newest first; what is chosen comes before the rest. */
export function Comments({ content, comments, diagram, onGo }: { content: BoardContent; comments: CommentInfo[]; diagram: DiagramInfo | undefined; onGo: (to: SceneChoice) => void }) {
  const { board } = content;
  const newest = comments.toReversed();
  const about = (c: CommentInfo) => !!diagram && c.key === diagram.key;
  const sorted = [...newest.filter(about), ...newest.filter((c) => !about(c))];
  const open = comments.filter((c) => !c.done).length;
  return (
    <>
      <SidePanelContent>
        {sorted.length ? (
          <CommentList label="Comments">
            {sorted.map((c) => (
              <Thread key={c.id} comment={c} content={content} onGo={onGo} />
            ))}
          </CommentList>
        ) : (
          <EmptyState size="sm" icon={<MessageSquare />} title="No comments yet" description="Click a part of a drawing and write what should change. An agent reads it." />
        )}
      </SidePanelContent>
      {board.archived ? null : (
        <Stack gap="sm" padding="md" align="stretch">
          {open ? (
            <Stack direction="row" justify="end">
              <CopyForAgent board={board} work="Work on the open comments of" label="Copy for an agent" />
            </Stack>
          ) : null}
          <Write board={board.id} where={`new ${board.id} ${diagram?.key ?? ""}`} about={{ key: diagram?.key ?? null, part: null }} placeholder={diagram ? `Comment on ${diagram.title || diagram.key}\u2026` : "Comment on the whole board\u2026"} />
        </Stack>
      )}
    </>
  );
}

/** What was said about one part, and the box to say more, for the window beside it. */
export function PartComments({ content, comments, diagram, part }: { content: BoardContent; comments: CommentInfo[]; diagram: DiagramInfo; part: PartInfo }) {
  const { board } = content;
  const here = comments.filter((c) => c.key === diagram.key && c.part === part.key);
  return (
    <Stack gap="sm">
      {here.length ? (
        <CommentList label="Comments on this part">
          {here.map((c) => (
            <Thread key={c.id} comment={c} content={content} />
          ))}
        </CommentList>
      ) : null}
      {board.archived ? (
        here.length ? null : <Text variant="muted">No comments.</Text>
      ) : (
        <Write board={board.id} where={`new ${board.id} ${diagram.key} ${part.key}`} about={{ key: diagram.key, part: part.key }} placeholder="What should change?" />
      )}
    </Stack>
  );
}
