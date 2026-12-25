import type { Kernel, SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { AREAS, type Area, type Host, type Methods } from "@twodb/cord-ui";
import { onOpen, pushOf, removeNotices } from "./worker.ts";

export function cordHost(workspace: string, spaces: SpaceId[]): Host {
  const host = webHost<Methods & Pick<Kernel.Methods, "kernel.push.key" | "kernel.push.add" | "kernel.push.remove">, Area>(workspace, spaces, AREAS);
  return {
    ...host,
    addressOf: (page) => `${location.origin}/cord${page}`,
    push: pushOf(host),
    onRead: removeNotices,
    onOpen: (go) => onOpen(workspace, go),
  };
}
