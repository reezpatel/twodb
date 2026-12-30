import { ArrowUp, Bot, Check, RotateCcw } from "lucide-react";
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

function Message({ name, time, text, agent, about, actions }: Omit<CommentMessage, "id"> & { about?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 px-3.5 py-3">
      <div className="flex min-h-7 items-center gap-2">
        <Face name={name} agent={agent} />
        <span className="typ-body-bold min-w-0 truncate">{name}</span>
        <span className="typ-caption shrink-0">{time}</span>
        {actions ? <span className="typ-caption ml-auto flex shrink-0 items-center gap-0.5">{actions}</span> : null}
      </div>
      {about}
      <p className="typ-body whitespace-pre-wrap leading-[22px] [overflow-wrap:anywhere]">{text}</p>
    </div>
  );
}

/** One line to write in, with the button that sends it. Enter sends, Shift and Enter makes a new line. */
function Write({ label, placeholder, onSubmit, start, framed }: { label: string; placeholder: string; onSubmit: (text: string) => void; start?: React.ReactNode; framed?: boolean }) {
  const [text, setText] = React.useState("");
  const send = () => {
    if (!text.trim()) return;
    onSubmit(text.trim());
    setText("");
  };
  return (
    <div className={cn("flex", framed ? "flex-col gap-1 rounded-[10px] border border-outline bg-card p-2 shadow-sm focus-within:border-ink/30" : "items-end gap-2 px-2 py-1.5")}>
      <Textarea
        aria-label={label}
        placeholder={placeholder}
        appearance="message"
        height="content"
        resize="none"
        rows={1}
        minLines={framed ? 2 : 1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          send();
        }}
      />
      <div className={cn("flex shrink-0 items-center gap-2", framed && "justify-between")}>
        {framed ? <div className="min-w-0">{start}</div> : null}
        <Button size="iconSm" variant={text.trim() ? "primary" : "soft"} shape="pill" aria-label="Send" disabled={!text.trim()} onClick={send}>
          <ArrowUp />
        </Button>
      </div>
    </div>
  );
}

export interface CommentComposerProps {
  label?: string;
  placeholder?: string;
  onSubmit: (text: string) => void;
  /** Left of the send button, such as what the comment is about. */
  start?: React.ReactNode;
}
/** Where a new thread is begun. */
export function CommentComposer({ label = "Comment", placeholder = "Leave a comment…", onSubmit, start }: CommentComposerProps) {
  return <Write framed label={label} placeholder={placeholder} onSubmit={onSubmit} start={start} />;
}

export interface CommentThreadProps {
  comment: CommentMessage;
  replies?: CommentMessage[];
  /** What it is about, shown above its text. */
  about?: { label: string; onOpen?: () => void };
  resolved?: boolean;
  /** Left out, it cannot be resolved or opened again. */
  onResolve?: () => void;
  /** Left out, nothing can be answered. */
  onReply?: (text: string) => void;
  /** More to do with it, at the end of its first line. */
  actions?: React.ReactNode;
}

/** A comment and what was answered, in one card. */
export function CommentThread({ comment, replies = [], about, resolved, onResolve, onReply, actions }: CommentThreadProps) {
  return (
    <article data-slot="comment-thread" data-resolved={resolved || undefined} aria-label={`Comment by ${comment.name}`} className="flex flex-col divide-y divide-outline rounded-[10px] border border-outline bg-card shadow-sm">
      <Message
        {...comment}
        about={
          about ? (
            about.onOpen ? (
              <button type="button" onClick={about.onOpen} className="typ-caption max-w-full self-start truncate border-l-2 border-ink/25 pl-2 text-left outline-none hover:border-ion-deep focus-visible:outline-2 focus-visible:outline-ion-deep">
                {about.label}
              </button>
            ) : (
              <span className="typ-caption truncate border-l-2 border-ink/25 pl-2">{about.label}</span>
            )
          ) : null
        }
        actions={
          <>
            {onResolve ? (
              <IconButton label={resolved ? "Open it again" : "Resolve"} onClick={onResolve}>
                {resolved ? <RotateCcw /> : <Check />}
              </IconButton>
            ) : null}
            {actions}
          </>
        }
      />
      {replies.map(({ id, ...reply }) => (
        <Message key={id} {...reply} />
      ))}
      {onReply && !resolved ? <Write label={`Reply to ${comment.name}`} placeholder="Leave a reply…" onSubmit={onReply} /> : null}
    </article>
  );
}
