import { Lock, UsersRound } from "lucide-react";
import * as React from "react";
import { Chip } from "../chip";
import { Card, CardContent } from "../card";
import { OpenRow } from "../open-row";
import { Text } from "../text";

export interface KeeperBoardRowProps {
  name: string;
  icon?: React.ReactNode;
  color?: string;
  shared: boolean;
  members: number;
  pins: number;
  sections?: number;
  onOpen: () => void;
}

/** A board in one joined, edge-to-edge list. */
export function KeeperBoardRow({ name, icon, color, shared, members, pins, sections = 0, onOpen }: KeeperBoardRowProps) {
  return <OpenRow
    title={name}
    media={<span aria-hidden className="typ-heading-3 flex size-8 items-center justify-center" style={color ? { color } : undefined}>{icon ?? "🔖"}</span>}
    description={`${pins} ${pins === 1 ? "pin" : "pins"}${sections ? ` · ${sections} sections` : ""} · ${members} ${members === 1 ? "member" : "members"}`}
    actions={<Chip readOnly size="sm" tone={shared ? "info" : "neutral"} icon={shared ? <UsersRound /> : <Lock />}>{shared ? "Shared" : "Private"}</Chip>}
    onOpen={onOpen}
  />;
}

export interface KeeperBoardCardProps {
  name: string;
  icon?: React.ReactNode;
  color?: string;
  shared: boolean;
  members: number;
  pins: number;
  sections?: number;
  /** Adds the shared hatched top band used for collection destinations. */
  hatched?: boolean;
  onOpen: () => void;
}

/** A compact board destination with an emoji, content counts, and explicit privacy. */
export function KeeperBoardCard({ name, icon, color, shared, members, pins, sections = 0, hatched = false, onOpen }: KeeperBoardCardProps) {
  return (
    <Card
      data-slot="keeper-board-card"
      hatched={hatched}
      role="link"
      tabIndex={0}
      aria-label={`Open ${name} board`}
      className="group flex h-full cursor-pointer flex-col transition-colors focus-visible:border-ion-deep focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 hover:border-outline-strong"
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        onOpen();
      }}
    >
      <CardContent className="flex min-h-0 flex-1 items-center gap-3 p-3">
        <span aria-hidden className="typ-heading-3 flex size-9 shrink-0 items-center justify-center rounded-md border border-outline bg-paper" style={color ? { color } : undefined}>{icon ?? "🔖"}</span>
        <div className="min-w-0 flex-1">
          <span className="typ-body-bold block truncate group-hover:underline">{name}</span>
          <Text variant="caption" className="mt-0.5 block truncate">{pins} {pins === 1 ? "pin" : "pins"}{sections ? ` · ${sections} sections` : ""} · {members} {members === 1 ? "member" : "members"}</Text>
        </div>
        <Chip readOnly size="sm" tone={shared ? "info" : "neutral"} icon={shared ? <UsersRound /> : <Lock />}>{shared ? "Shared" : "Private"}</Chip>
      </CardContent>
    </Card>
  );
}
