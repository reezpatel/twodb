import type { ReactNode } from "react";
import { Alert, Avatar, Badge, Label, Skeleton, Stack, Switch, Text, type AvatarProps } from "../../src";
import { ME, personOf } from "./mock";
import { useCord, withNames } from "./store";
import type { CallInfo, Chat, Message } from "./types";

export const nameOf = (id: string) => personOf(id)?.name ?? "Somebody who left";
export const firstName = (id: string) => nameOf(id).split(" ")[0]!;
export const youOr = (id: string) => (id === ME ? "You" : nameOf(id));
export const otherOf = (chat: Chat) => (chat.kind === "direct" ? personOf(chat.members.find((m) => m !== ME) ?? "") : undefined);
export const whenOf = (m: Message) => (m.day === "Today" ? m.time : m.day);
export const pinnedFirst = (a: Chat, b: Chat) => Number(!!b.pinned) - Number(!!a.pinned);

export function Face({ id, size, online }: { id: string; size?: AvatarProps["size"]; online?: boolean }) {
  return <Avatar name={nameOf(id)} size={size} status={online && personOf(id)?.online ? "online" : undefined} />;
}
export function ChatFace({ chat, size, online }: { chat: Chat; size?: AvatarProps["size"]; online?: boolean }) {
  const other = otherOf(chat);
  return other ? <Face id={other.id} size={size} online={online} /> : <Avatar name={chat.title} size={size} shape="square" />;
}
/** Nobody can tell from a name that it is a program. */
export const AgentBadge = ({ id }: { id: string | undefined }) => (id && personOf(id)?.agent ? <Badge size="sm">Agent</Badge> : null);

export function callText(call: CallInfo, mine: boolean): string {
  const what = call.video ? "Video call" : "Voice call";
  if (call.state === "ended") return `${what}, ${call.lasted}`;
  if (call.state === "missed") return mine ? `${what}, no answer` : `Missed ${what.toLowerCase()}`;
  return mine ? `${what}, declined` : `${what}, you declined`;
}
/** A message in one line, as in the list of chats. */
export function oneLine(m: Message): string {
  if (m.deleted) return "Deleted message";
  if (m.kind === "voice") return "🎤 Voice message";
  if (m.kind === "call") return callText(m.call!, m.by === ME);
  const text = withNames(m.text ?? "").replace(/[*`]/g, "").replace(/\s*\n+(?:- )?\s*/g, " ");
  const file = m.files?.[0];
  const files = !file ? "" : file.src ? (m.files!.length === 1 ? "📷 Picture" : `📷 ${m.files!.length} pictures`) : `📎 ${file.name}`;
  return [files, text].filter(Boolean).join(" · ");
}
export const typingText = (names: string[]) => (names.length === 1 ? `${names[0]} is typing…` : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : `${names.length} people are typing…`);
/** Why the user cannot write here. */
export function mayNotWrite(chat: Chat): string | undefined {
  if (chat.onlyAdminsWrite && !chat.admins.includes(ME)) return "Only the admins write in this group.";
  if (otherOf(chat)?.left) return "This person is not in the workspace any more.";
  return undefined;
}

/** Rows that are still on their way, or a way to try again. */
export function Loaded({ what, children }: { what: string; children: ReactNode }) {
  const { state, setQuery } = useCord();
  if (state === "error")
    return (
      <Stack padding="md">
        <Alert tone="danger" icon action={{ label: "Try again", onClick: () => setQuery({ state: null }) }}>{what} could not be loaded.</Alert>
      </Stack>
    );
  if (state === "loading")
    return (
      <div role="status" aria-label={`Loading: ${what}`} className="flex flex-col">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-2.5 py-2.5">
            <Skeleton className="size-9 shrink-0 rounded-full" />
            <div className="grid flex-1 gap-2">
              <Skeleton className="h-3.5 w-1/2" />
              <Skeleton className="h-3 w-4/5" />
            </div>
          </div>
        ))}
      </div>
    );
  return <>{children}</>;
}

export function Choice({ id, label, hint, on, onChange }: { id: string; label: string; hint?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Stack direction="row" align="center" justify="between" gap="md">
      <Stack grow>
        <Label htmlFor={id}>{label}</Label>
        {hint ? <Text variant="hint">{hint}</Text> : null}
      </Stack>
      <Switch id={id} checked={on} onCheckedChange={onChange} />
    </Stack>
  );
}

