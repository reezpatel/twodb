import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Avatar, Button, Checkbox, EmptyState, Feed, FeedItem, Field, IconButton, Label, Markdown, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { Bot, Check, CornerDownRight, MessageSquare, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { CommentInfo } from "../api/layers.ts";
import { draftOf, keepDraft } from "../lib/unsaved.ts";
import { useLayers } from "../parts/context.tsx";
import { useAction, useHost, useQuickAction } from "../parts/data.ts";
import type { BesideProps } from "./Beside.tsx";
import { CopyForAgent } from "./CopyForAgent.tsx";

export function Comments(p: BesideProps) {
  const { content, comments, diagram, part } = p;
  const { board } = content;
  const [done, setDone] = useState(false);
  const box = useId();
  const open = comments.filter((c) => !c.done).length;
  const shown = comments.filter((c) => done || !c.done).toReversed();
  // What is chosen comes first; the others stay in their order.
  const about = (c: CommentInfo) => !!diagram && c.key === diagram.key && (!part || c.part === part.key);
  const sorted = [...shown.filter(about), ...shown.filter((c) => !about(c))];
  return (
    <Stack gap="md">
      {board.archived ? null : <Write {...p} />}
      <Stack direction="row" gap="sm" align="center" justify="between" wrap>
        <Stack direction="row" gap="sm" align="center">
          <Checkbox id={box} checked={done} onCheckedChange={(on) => setDone(on === true)} />
          <Label htmlFor={box}>Show done</Label>
        </Stack>
        {open && !board.archived ? <CopyForAgent board={board} work="Work on the open comments of" label="Copy for an agent" /> : null}
      </Stack>
      {sorted.length ? (
        <Feed label="Comments">
          {sorted.map((c) => (
            <One key={c.id} comment={c} {...p} />
          ))}
        </Feed>
      ) : (
        <EmptyState size="sm" icon={<MessageSquare />} title={comments.length ? "All done" : "No comments yet"} description={comments.length ? undefined : "Click a part and write what should change. An agent reads it."} />
      )}
    </Stack>
  );
}

/** A new comment about what is chosen. */
function Write({ content, diagram, part, onChoose }: BesideProps) {
  const { board, diagrams } = content;
  // Values of a list cannot hold two ids otherwise, as a key of a part may have any letter.
  const value = JSON.stringify(diagram ? (part ? [diagram.id, part.key] : [diagram.id]) : []);
  const options = [
    { value: "[]", label: "The whole board" },
    ...diagrams.map((d) => ({ label: d.title || d.key, options: [{ value: JSON.stringify([d.id]), label: "The whole diagram", text: d.title || d.key }, ...d.parts.map((p) => ({ value: JSON.stringify([d.id, p.key]), label: p.name }))] })),
  ];
  return (
    <Stack gap="sm">
      <Field label="About">
        <Select
          aria-label="About"
          searchable
          value={value}
          options={options}
          onValueChange={(v) => {
            const [scene, part] = JSON.parse(v) as [string?, string?];
            onChoose(scene ? { scene, ...(part === undefined ? {} : { part }) } : undefined);
          }}
        />
      </Field>
      <Editor board={board.id} where={`new ${board.id}`} label="Comment" placeholder="What should change?" send="Comment" about={{ key: diagram?.key ?? null, part: part?.key ?? null }} />
    </Stack>
  );
}

interface EditorProps {
  board: BesideProps["content"]["board"]["id"];
  /** What is written stays there until it is sent. */
  where: string;
  label: string;
  placeholder: string;
  send: string;
  about: { key?: string | null; part?: string | null; answer_to?: CommentInfo["id"] };
  focus?: boolean;
  onDone?: () => void;
}
function Editor({ board, where, label, placeholder, send, about, focus, onDone }: EditorProps) {
  const host = useHost();
  const [text, setText] = useState(() => draftOf(where));
  // The same again after a lost reply, so it is not there twice.
  const id = useRef(newId<"Comment">());
  const add = useAction((text: string) => host.call("layers.comment.add", { board, id: id.current, text, ...about }), ["comments", "board"]);
  useEffect(() => keepDraft(where, text), [where, text]);
  const submit = () => {
    if (!text.trim() || add.isPending) return;
    add.mutate(text, {
      onSuccess: () => {
        id.current = newId<"Comment">();
        setText("");
        keepDraft(where, "");
        onDone?.();
      },
    });
  };
  return (
    <Stack gap="sm">
      <Textarea aria-label={label} placeholder={placeholder} rows={3} maxLength={5000} autoFocus={focus} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && (e.preventDefault(), submit())} />
      {add.error ? (
        <Alert tone="danger" icon>
          {messageOf(add.error)}
        </Alert>
      ) : null}
      <Stack direction="row" gap="sm">
        <Button size="sm" loading={add.isPending} disabled={!text.trim()} onClick={submit}>
          {send}
        </Button>
        {onDone ? (
          <Button size="sm" variant="ghost" onClick={() => (keepDraft(where, ""), onDone())}>
            Cancel
          </Button>
        ) : null}
      </Stack>
    </Stack>
  );
}

function One({ comment: c, content, onGo }: BesideProps & { comment: CommentInfo }) {
  const host = useHost();
  const { me, nameOf, shows } = useLayers();
  const { toast } = useToasts();
  const [answering, setAnswering] = useState(() => !!draftOf(c.id));
  const finish = useQuickAction((done: boolean) => host.call("layers.comment.finish", { id: c.id, done }), ["comments", "board"]);
  const remove = useQuickAction(() => host.call("layers.comment.delete", { id: c.id }), ["comments", "board"], "The comment was deleted.");
  const diagram = content.diagrams.find((d) => d.key === c.key);
  const there = diagram?.parts.some((p) => p.key === c.part);
  const target = c.key === null ? "The whole board" : `${diagram ? diagram.title || diagram.key : c.key}${c.part === null ? "" : ` \u203a ${c.part_name}`}`;
  const free = !content.board.archived;
  const who = (by: string, agent: string) => (agent ? `${agent} for ${nameOf(by)}` : nameOf(by));
  return (
    <FeedItem
      variant="card"
      media={c.agent ? <Bot /> : <Avatar size="sm" name={nameOf(c.by)} />}
      title={who(c.by, c.agent)}
      time={shows.short(c.at)}
      actions={
        free ? (
          <>
            <IconButton size="sm" label="Answer" onClick={() => setAnswering(true)}>
              <CornerDownRight />
            </IconButton>
            {c.by === me.user ? (
              <IconButton size="sm" variant="danger" label="Delete the comment" disabled={remove.busy} onClick={() => remove.run(undefined)}>
                <Trash2 />
              </IconButton>
            ) : null}
            <IconButton size="sm" label={c.done ? "Open again" : "Done"} disabled={finish.busy} onClick={() => void finish.start(!c.done).then(() => c.done || toast("Done.", { action: { label: "Undo", run: () => finish.run(false) } }), () => {})}>
              {c.done ? <RotateCcw /> : <Check />}
            </IconButton>
          </>
        ) : undefined
      }
    >
      <Stack gap="sm" align="start">
        {diagram ? (
          <Button variant="link" size="xs" onClick={() => onGo({ scene: diagram.id, ...(there && c.part !== null ? { part: c.part } : {}) })}>
            {target}
          </Button>
        ) : (
          <Text variant="caption">{target}</Text>
        )}
        {(c.part !== null && !there) || (c.key !== null && !diagram) ? <Text variant="caption">It is not there any more.</Text> : null}
        <Markdown dialect="chat">{c.text}</Markdown>
        {c.answers.map((a) => (
          <Stack key={a.id} gap="xs">
            <Text variant="caption">
              {who(a.by, a.agent)}, {shows.short(a.at)}
            </Text>
            <Markdown dialect="chat">{a.text}</Markdown>
          </Stack>
        ))}
      </Stack>
      {answering && free ? <Editor board={content.board.id} where={c.id} label="Answer" placeholder="Answer" send="Answer" about={{ answer_to: c.id }} focus onDone={() => setAnswering(false)} /> : null}
    </FeedItem>
  );
}
