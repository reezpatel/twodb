import { Lock, UserRound, UsersRound } from "lucide-react";
import * as React from "react";
import { Badge } from "../badge";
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
  archived?: boolean;
  onOpen: () => void;
}

/** Ordered-list board destination with explicit privacy and membership metadata. */
export function KeeperBoardCard({ name, icon, color, shared, members, pins, sections = 0, archived, onOpen }: KeeperBoardCardProps) {
  return (
    <Card data-slot="keeper-board-card" className={cn("group h-full transition-colors focus-within:border-ion-deep hover:border-outline-strong", archived && "opacity-70")}>
      <CardContent className="flex h-full flex-col gap-5 p-5">
        <Stack direction="row" align="start" justify="between" gap="md">
          <span aria-hidden className="flex size-11 items-center justify-center rounded-[10px] border border-outline bg-paper text-xl" style={color ? { color } : undefined}>{icon ?? (shared ? <UsersRound /> : <Lock />)}</span>
          <Badge size="sm" tone={shared ? "info" : "neutral"} icon={shared ? <UsersRound /> : <Lock />}>{shared ? "Shared" : "Private"}</Badge>
        </Stack>
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onOpen} className="max-w-full rounded-sm text-left font-sans text-lg font-semibold leading-7 text-ink outline-none [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2">{name}</button>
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
