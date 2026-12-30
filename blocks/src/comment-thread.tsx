import { ArrowUp, Bot, Check, ChevronDown, RotateCcw } from "lucide-react";
import * as React from "react";
import { Avatar } from "./avatar";
import { Button } from "./button";
import { IconButton } from "./icon-button";
import { Textarea } from "./textarea";
import { cn } from "./utils";

export interface CommentMessage {
  id: string;
  name: string;
  time: string;
  text: string;
  /** Shown instead of `text`, such as formatted. `text` is still what a folded thread shows. */
  body?: React.ReactNode;
  /** Written by an agent. */
  agent?: boolean;
}

const Face = ({ name, agent }: { name: string; agent?: boolean }) =>
  agent ? (
    <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ink typ-inverse [&_svg]:size-3.5">
      <Bot />
    </span>
  ) : (
    <Avatar size="xs" name={name} />
  );

/** Who wrote it, and below that what was written. */
function Message({ name, time, agent, text, body, children }: Omit<CommentMessage, "id"> & { children?: React.ReactNode }) {
  return (
    <div className="typ-body flex flex-col gap-1.5 px-3 py-2.5">
      <div className="typ-caption flex min-h-7 items-center gap-2">
        <Face name={name} agent={agent} />
        <span className="typ-body-bold min-w-0 truncate">{name}</span>
        <span className="typ-caption shrink-0">{time}</span>
        {children}
      </div>
      {body ?? <p className="typ-body whitespace-pre-wrap leading-[22px] [overflow-wrap:anywhere]">{text}</p>}
    </div>
  );
}

/** A field without a frame, with the button that sends it. Enter sends, Shift and Enter makes a new line. */
function Write({ label, placeholder, onSubmit, before, start, tall, draft, onDraft, autoFocus }: { label: string; placeholder: string; onSubmit: (text: string) => void | Promise<unknown>; before?: React.ReactNode; start?: React.ReactNode; tall?: boolean; draft?: string; onDraft?: (text: string) => void; autoFocus?: boolean }) {
  const [text, setText] = React.useState(draft ?? "");
  const [busy, setBusy] = React.useState(false);
  const change = (next: string) => {
    setText(next);
    onDraft?.(next);
  };
  const send = () => {
    if (!text.trim() || busy) return;
    const sent = onSubmit(text.trim());
    if (!sent) return change("");
    // What could not be sent stays where it is.
    setBusy(true);
    void sent.then(() => change(""), () => {}).finally(() => setBusy(false));
  };
  return (
    <div className={cn("typ-body flex", tall ? "flex-col gap-1" : "items-end gap-2")}>
      {before ? <span className="typ-caption flex h-9 shrink-0 items-center">{before}</span> : null}
      <Textarea
        aria-label={label}
        placeholder={placeholder}
        appearance="message"
        height="content"
        resize="none"
        rows={1}
        minLines={tall ? 2 : 1}
        maxLength={5000}
        autoFocus={autoFocus}
        value={text}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          send();
        }}
      />
      <div className={cn("typ-caption flex shrink-0 items-center gap-2", tall ? "justify-between" : "h-9")}>
        {tall ? <div className="typ-caption min-w-0">{start}</div> : null}
        <Button size="iconSm" variant={text.trim() ? "primary" : "soft"} shape="pill" aria-label="Send" disabled={!text.trim() || busy} onClick={send}>
          <ArrowUp />
        </Button>
      </div>
    </div>
  );
}

export interface CommentComposerProps {
  label?: string;
  placeholder?: string;
  /** With a promise, the text is kept until it is kept by the server. */
  onSubmit: (text: string) => void | Promise<unknown>;
  /** What was begun before. */
  draft?: string;
  onDraft?: (text: string) => void;
  /** Left of the send button, such as what the comment is about. */
  start?: React.ReactNode;
}
/** Where a new thread is begun. */
export function CommentComposer({ label = "Comment", placeholder = "Leave a comment…", onSubmit, start, draft, onDraft }: CommentComposerProps) {
  return (
    <div data-slot="comment-composer" className="typ-body rounded-[10px] border border-outline bg-card p-2 shadow-sm">
      <Write tall label={label} placeholder={placeholder} onSubmit={onSubmit} start={start} draft={draft} onDraft={onDraft} />
    </div>
  );
}

export interface CommentThreadProps {
  comment: CommentMessage;
  replies?: CommentMessage[];
  /** What it is about, shown above the card's first line. */
  about?: { label: string; onOpen?: () => void };
  /** It is folded to one line, which a click unfolds. */
  resolved?: boolean;
  /** Left out, it cannot be resolved or opened again. */
  onResolve?: () => void;
  /** Left out, nothing can be answered. */
  onReply?: (text: string) => void | Promise<unknown>;
  /** A reply that was begun before. */
  replyDraft?: string;
  onReplyDraft?: (text: string) => void;
  /** Who reads, for the face beside the field for a reply. */
  me?: string;
  /** More to do with it, at the end of its first line. */
  actions?: React.ReactNode;
}

/** A comment and what was answered, in one card. A resolved one is a single line until it is asked for. */
export function CommentThread({ comment, replies = [], about, resolved, onResolve, onReply, replyDraft, onReplyDraft, me, actions }: CommentThreadProps) {
  const [open, setOpen] = React.useState(false);
  // Resolving folds it again.
  const [was, setWas] = React.useState(resolved);
  if (was !== resolved) {
    setWas(resolved);
    setOpen(false);
  }
  const common = { "data-slot": "comment-thread", "data-resolved": resolved || undefined, "aria-label": `Comment by ${comment.name}` };
  if (resolved && !open)
    return (
      <article {...common} className="typ-body">
        <button type="button" aria-expanded={false} onClick={() => setOpen(true)} className="typ-caption flex w-full items-center gap-2 rounded-[10px] px-3 py-2 text-left outline-none hover:bg-ink/[0.04] focus-visible:outline-2 focus-visible:outline-ion-deep">
          <Check aria-hidden className="size-4 shrink-0 typ-success" />
          <span className="typ-caption min-w-0 flex-1 truncate">{comment.text}</span>
          <span className="typ-success shrink-0">Resolved</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0" />
        </button>
      </article>
    );
  return (
    <article {...common} className="typ-body flex flex-col divide-y divide-outline rounded-[10px] border border-outline bg-card shadow-sm">
      {about ? (
        <div className="typ-caption flex min-w-0 px-3 py-1.5">
          {about.onOpen ? (
            <button type="button" onClick={about.onOpen} className="typ-caption min-w-0 truncate rounded-sm text-left outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep">
              {about.label}
            </button>
          ) : (
            <span className="typ-caption truncate">{about.label}</span>
          )}
        </div>
      ) : null}
      <Message {...comment}>
        {resolved ? <span className="typ-success shrink-0">Resolved</span> : null}
        <span className="typ-caption ml-auto flex shrink-0 items-center gap-0.5">
          {onResolve ? (
            <IconButton label={resolved ? "Open it again" : "Resolve"} onClick={onResolve}>
              {resolved ? <RotateCcw /> : <Check />}
            </IconButton>
          ) : null}
          {actions}
          {resolved ? (
            <IconButton label="Fold" aria-expanded onClick={() => setOpen(false)}>
              <ChevronDown className="rotate-180" />
            </IconButton>
          ) : null}
        </span>
      </Message>
      {replies.map(({ id, ...reply }) => (
        <Message key={id} {...reply} />
      ))}
      {onReply && !resolved ? (
        <div className="typ-body px-3 py-1">
          <Write label={`Reply to ${comment.name}`} placeholder="Leave a reply…" onSubmit={onReply} draft={replyDraft} onDraft={onReplyDraft} before={me ? <Face name={me} /> : null} />
        </div>
      ) : null}
    </article>
  );
}

/** Threads one below the other. */
export function CommentList({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} data-slot="comment-list" className="typ-body flex flex-col gap-3">
      {children}
    </div>
  );
}
