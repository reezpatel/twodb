import { Avatar, Badge, type AvatarProps } from "@twodb/blocks";
import type { ChatInfo, PersonRow } from "../api/cord.ts";
import { describe, useCord, usePeople, useStore } from "./context.tsx";
import { placeOfPerson, useAvatar } from "./files.ts";

type Size = AvatarProps["size"];
/** The picture of a person. */
export function Face({ id, size, online = false }: { id: string; size?: Size; online?: boolean }) {
  const person = useStore((s) => s.people.get(id));
  const here = useStore((s) => online && !!s.presence.get(id)?.online);
  const src = useAvatar(placeOfPerson(person));
  return <Avatar name={person?.name ?? "Somebody who left"} src={src} size={size} status={here ? "online" : undefined} />;
}
/** The picture of a chat: of the other person, or of the group. */
export function ChatFace({ chat, size, online }: { chat: ChatInfo; size?: Size; online?: boolean }) {
  const { me } = useCord();
  const { all } = usePeople();
  const shown = describe(chat, me.user, all);
  const src = useAvatar(shown.other ? null : shown.picture);
  if (shown.other) return <Face id={shown.other.id} size={size} online={online} />;
  return <Avatar name={shown.title} src={src} size={size} shape={chat.chat.kind === "group" ? "square" : "circle"} />;
}
/** Nobody can tell from a name that it is a program. */
export const AgentBadge = ({ person }: { person: PersonRow | undefined }) => (person?.kind === "agent" ? <Badge size="sm">Agent</Badge> : null);
