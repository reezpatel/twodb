import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton } from "@twodb/blocks";
import { MoreHorizontal, Pencil, Trash2, UserRoundCog } from "lucide-react";
import { useDrive } from "../context.tsx";
import type { DriveInfo } from "../api/twodrive.ts";

export function DriveAdminMenu({ drive }: { drive: DriveInfo }) {
  const { setDialog, start } = useDrive();
  if (drive.kind !== "shared") return null;
  const manager = drive.role === "manage";
  if (!manager && !start.can_recover_drives) return null;
  return <DropdownMenu><DropdownMenuTrigger asChild><IconButton label={`Administer ${drive.name}`} size="xl"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end">
    {manager ? <DropdownMenuItem onSelect={() => setDialog({ kind: "rename-drive", drive })}><Pencil />Rename drive</DropdownMenuItem> : null}
    {start.can_recover_drives ? <DropdownMenuItem onSelect={() => setDialog({ kind: "recover-drive", drive })}><UserRoundCog />Recover manager</DropdownMenuItem> : null}
    {manager ? <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete-drive", drive })}><Trash2 />Delete shared drive</DropdownMenuItem> : null}
  </DropdownMenuContent></DropdownMenu>;
}
