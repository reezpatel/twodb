import { Lock, UserRound, UsersRound } from "lucide-react";
import * as React from "react";
import { Badge } from "../badge";
import { Chip } from "../chip";
import { Card, CardContent } from "../card";
import { Stack } from "../layout";
import { Text } from "../text";
import { cn } from "../utils";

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
  archived?: boolean;
  onOpen: () => void;
}

/** Board destination with explicit privacy, membership, and archive metadata. */
export function KeeperBoardCard({ name, icon, color, shared, members, pins, sections = 0, hatched = false, archived, onOpen }: KeeperBoardCardProps) {
  return (
    <Card
      data-slot="keeper-board-card"
      hatched={hatched}
      role="link"
      tabIndex={0}
      aria-label={`Open ${name} board`}
      className={cn("group flex h-full cursor-pointer flex-col transition-colors focus-visible:border-ion-deep focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 hover:border-outline-strong", archived && "opacity-70")}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        onOpen();
      }}
    >
      <CardContent className="flex min-h-0 flex-1 flex-col gap-5 p-5">
        <Stack direction="row" align="start" justify="between" gap="md">
          <span aria-hidden className="typ-heading-3 flex size-11 items-center justify-center rounded-[10px] border border-outline bg-paper " style={color ? { color } : undefined}>{icon ?? (shared ? <UsersRound /> : <Lock />)}</span>
          <Chip readOnly size="sm" tone={shared ? "info" : "neutral"} icon={shared ? <UsersRound /> : <Lock />}>{shared ? "Shared" : "Private"}</Chip>
        </Stack>
        <div className="min-w-0 flex-1">
          <span className="typ-heading-4 block max-w-full leading-7 [overflow-wrap:anywhere] group-hover:underline">{name}</span>
          <Text variant="caption" className="mt-1">{pins} {pins === 1 ? "pin" : "pins"}{sections ? ` · ${sections} sections` : ""}</Text>
        </div>
        <Stack direction="row" align="center" justify="between" gap="sm" className="border-t border-outline pt-3">
          <Text variant="tiny" className="inline-flex items-center gap-1.5"><UserRound aria-hidden className="size-3.5" />{members} {members === 1 ? "member" : "members"}</Text>
          {archived ? <Badge size="sm">Archived</Badge> : <Text variant="tiny">Ordered list</Text>}
        </Stack>
      </CardContent>
    </Card>
  );
}
